import { createHash } from 'node:crypto';
import type { Response } from 'express';
import type { CompanyScopedRequest } from '../middleware/company.js';
import prisma from '../prisma.js';

function packSize(pack: string | null) {
  return Number(pack?.trim().match(/^(?:1\s*[*x×]\s*)?([1-9]\d*)(?:\s*(?:[a-z]+|\([^)]+\)|'s))?$/i)?.[1]);
}

class ReviewRequired extends Error {}

// Preserve documented strip counts and explicitly recorded loose units.
export async function correctPack(companyId: string, userId: string, lineId: string,
  confirmation?: { token: string; count: number; reason?: string }, target = 1) {
  if (!Number.isSafeInteger(target) || target < 1 || target > 2147483647)
    throw new ReviewRequired('Enter a positive whole number of units per pack.');
  const reason = confirmation?.reason?.trim() || 'Owner verified pack against bills and physical count';
  if (reason.length > 300) throw new ReviewRequired('Use up to 300 characters for the reason.');
  return prisma.$transaction(async tx => {
    const source = await tx.purchaseItem.findFirst({
      where: { id: lineId, purchase: { companyId, status: { not: 'CANCELLED' } } }
    });
    if (!source) throw new ReviewRequired('Reopen the saved bill and try again.');
    const batch = await tx.batch.findFirstOrThrow({
      where: { id: source.batchId, companyId, itemId: source.itemId, item: { companyId } },
      include: {
        item: true,
        purchaseItems: { include: { purchase: true }, orderBy: { id: 'asc' } },
        invoiceItems: { include: { invoice: true }, orderBy: { id: 'asc' } },
        purchaseReturnItems: { include: { purchaseReturn: true }, orderBy: { id: 'asc' } },
        stockLedger: { orderBy: { id: 'asc' } }
      }
    });
    const factor = batch.conversionFactor ?? batch.item.conversionFactor;
    const lines = [];
    let before = 0, after = 0;
    for (const p of batch.purchaseItems) {
      if (p.purchase.status === 'CANCELLED') continue;
      const size = packSize(p.pack);
      if (p.purchase.companyId !== companyId || p.itemId !== batch.itemId ||
          !size || p.quantity % size || p.freeQuantity % size || p.quantity < 0 || p.freeQuantity < 0) {
        throw new ReviewRequired('Check the saved purchase pack and loose quantities before correcting this batch.');
      }
      before += p.quantity + p.freeQuantity;
      after += (p.quantity + p.freeQuantity) / size * target;
      lines.push({ kind: 'Purchase', number: p.purchase.invoiceNumber, id: p.id,
        pack: p.pack, old: p.quantity, oldFree: p.freeQuantity, quantity: p.quantity / size * target, freeQuantity: p.freeQuantity / size * target });
    }
    if (factor === target && lines.every(l => l.old === l.quantity && l.oldFree === l.freeQuantity))
      throw new ReviewRequired('This batch already uses the requested pack.');
    const outward = [
      ...batch.invoiceItems.filter(i => i.invoice.status !== 'CANCELLED').map(i =>
        ({ ...i, kind: 'Sale', number: i.invoice.invoiceNumber, companyId: i.invoice.companyId })),
      ...batch.purchaseReturnItems.map(i =>
        ({ ...i, kind: 'Return', number: i.purchaseReturn.returnNumber, companyId: i.purchaseReturn.companyId, freeQuantity: 0 }))
    ];
    for (const i of outward) {
      const size = packSize(i.pack);
      const loose = i.looseQty;
      // Legacy single-unit bills can omit the strip count.
      const strips = size === 1 && !i.strips && !loose ? i.quantity : i.strips;
      if (i.companyId !== companyId || i.itemId !== batch.itemId || !size ||
          strips < 0 || loose < 0 || i.freeQuantity < 0 || i.quantity !== strips * size + loose ||
          (i.freeQuantity && size !== target)) {
        throw new ReviewRequired('Review ambiguous strip, loose or free quantities on ' + i.number + ' before correcting this batch.');
      }
      const quantity = strips * target + loose;
      before -= i.quantity + i.freeQuantity;
      after -= quantity + i.freeQuantity;
      lines.push({ kind: i.kind, number: i.number, id: i.id, pack: i.pack, old: i.quantity,
        oldFree: i.freeQuantity, quantity, freeQuantity: i.freeQuantity, strips, loose });
    }
    if (lines.some(l => l.quantity + l.freeQuantity > 2147483647))
      throw new ReviewRequired('The corrected quantity exceeds the inventory limit.');
    if (after < 0) throw new ReviewRequired('Correction would leave negative stock. Review sales and returns first.');
    const ledger = batch.stockLedger.reduce((sum, e) => sum + e.quantity, 0);
    if (batch.stockLedger.some(e => e.companyId !== companyId || e.itemId !== batch.itemId ||
        !['PURCHASE','SALE','PURCHASE_RETURN','ADJUSTMENT'].includes(e.entryType)) ||
        ledger !== batch.currentStock || (ledger !== before && ledger !== after) || after < 0 || after > 2147483647)
      throw new ReviewRequired('Stock history does not reconcile. Review opening balances, adjustments and linked bills before correcting this batch.');
    const preview = { medicine: batch.item.name, batch: batch.batchNumber, factor, target, current: ledger, after, lines,
      priorAdjustment: ledger - before };
    const token = createHash('sha256').update(JSON.stringify({ batch, target })).digest('hex');
    if (!confirmation) return { ...preview, token };
    if (confirmation.token !== token || confirmation.count !== after)
      throw new ReviewRequired('Stock changed or the physical count differs. Review this batch again.');
    for (const line of lines) {
      const where = { id: line.id };
      const data = { pack: '1*' + target, quantity: line.quantity };
      if (!('strips' in line))
        await tx.purchaseItem.update({ where, data: { ...data, freeQuantity: line.freeQuantity } });
      else if (line.kind === 'Sale')
        await tx.invoiceItem.update({ where, data: { ...data, strips: line.strips } });
      else await tx.purchaseReturnItem.update({ where, data: { ...data, strips: line.strips } });
    }
    await tx.batch.update({ where: { id: batch.id }, data: { conversionFactor: target, currentStock: after } });
    await tx.stockLedger.create({ data: {
      companyId, itemId: batch.itemId, batchId: batch.id, createdBy: userId,
      entryType: 'ADJUSTMENT', quantity: after - ledger, unitPrice: batch.ptr,
      notes: 'Pack correction to 1*' + target + ' ' + JSON.stringify({ ...preview, reason })
    } });
    return { ...preview, token };
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}

export async function packCorrection(req: CompanyScopedRequest, res: Response) {
  if (req.company?.role.toLowerCase() !== 'owner') {
    res.status(403).json({ error: 'Only the owner can correct a batch.' });
    return;
  }
  try {
    if (!Number.isSafeInteger(req.body?.target)) throw new ReviewRequired('Refresh the purchase page and choose a pack size.');
    if (req.body.apply === true && (typeof req.body.reason !== 'string' || !req.body.reason.trim()))
      throw new ReviewRequired('Enter a reason for this correction.');
    const result = await correctPack(req.company.id, req.user!.userId, req.params.lineId,
      req.body?.apply === true ? { token: req.body.token, count: req.body.count, reason: req.body.reason } : undefined, req.body.target);
    res.json(result);
  } catch (err) {
    res.status(409).json({ error: err instanceof ReviewRequired ? err.message : 'Correction unavailable. Reload the bill and review stock history.' });
  }
}

// Scan in bounded pages. A different catalog default can be legitimate.
export async function packReport(req: CompanyScopedRequest, res: Response) {
  if (req.company?.role.toLowerCase() !== 'owner') {
    res.status(403).json({ error: 'Only the owner can review pack differences.' });
    return;
  }
  const companyId = req.company.id;
  const cursor = typeof req.query.after === 'string' ? req.query.after : '';
  try {
    const rows = await prisma.purchaseItem.findMany({
      where: { id: { gt: cursor }, purchase: { companyId, status: { not: 'CANCELLED' } },
        item: { companyId }, batch: { companyId } },
      orderBy: { id: 'asc' }, take: 501,
      select: { id: true, purchaseId: true, pack: true, purchase: { select: { invoiceNumber: true } },
        item: { select: { name: true, conversionFactor: true } },
        batch: { select: { batchNumber: true, conversionFactor: true, currentStock: true } } }
    });
    const issues = rows.slice(0, 500).flatMap(row => {
      const size = row.batch.conversionFactor ?? row.item.conversionFactor;
      const mismatch = packSize(row.pack) !== size;
      if (!mismatch && size === row.item.conversionFactor && row.batch.currentStock >= 0) return [];
      return [{ id: row.id, purchaseId: row.purchaseId, number: row.purchase.invoiceNumber,
        medicine: row.item.name, batch: row.batch.batchNumber, stock: row.batch.currentStock,
        pack: row.pack, size, catalog: row.item.conversionFactor }];
    });
    res.json({ issues, next: rows.length > 500 ? rows[499].id : null });
  } catch {
    res.status(500).json({ error: 'Could not review pack sizes. Retry the report.' });
  }
}
