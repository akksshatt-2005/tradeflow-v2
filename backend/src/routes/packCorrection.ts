import { createHash } from 'node:crypto';
import type { Response } from 'express';
import type { CompanyScopedRequest } from '../middleware/company.js';
import prisma from '../prisma.js';

function packSize(pack: string | null) {
  return Number(pack?.trim().match(/^(?:1\s*[*x×]\s*)?([1-9]\d*)(?:\s*(?:[a-z]+|\([^)]+\)|'s))?$/i)?.[1]);
}

class ReviewRequired extends Error {}

// Only convert whole packs to individually counted units. Never infer a loose
// sale's meaning from the current catalog default.
export async function correctPack(companyId: string, userId: string, lineId: string,
  confirmation?: { token: string; count: number }) {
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
      after += (p.quantity + p.freeQuantity) / size;
      lines.push({ kind: 'Purchase', number: p.purchase.invoiceNumber, id: p.id,
        pack: p.pack, old: p.quantity, oldFree: p.freeQuantity, quantity: p.quantity / size, freeQuantity: p.freeQuantity / size });
    }
    if (factor === 1 && lines.every(l => l.old === l.quantity && l.oldFree === l.freeQuantity))
      throw new ReviewRequired('This batch already uses single units.');
    const outward = [
      ...batch.invoiceItems.filter(i => i.invoice.status !== 'CANCELLED').map(i =>
        ({ ...i, kind: 'Sale', number: i.invoice.invoiceNumber, companyId: i.invoice.companyId })),
      ...batch.purchaseReturnItems.map(i =>
        ({ ...i, kind: 'Return', number: i.purchaseReturn.returnNumber, companyId: i.purchaseReturn.companyId, freeQuantity: 0 }))
    ];
    for (const i of outward) {
      const quantity = i.strips || i.quantity;
      const savedSize = packSize(i.pack);
      const saleSize = savedSize || factor;
      if (i.companyId !== companyId || i.itemId !== batch.itemId || i.looseQty || i.quantity < 0 ||
          i.freeQuantity < 0 || i.strips < 0 || (i.strips && i.quantity !== quantity * saleSize) ||
          (saleSize !== 1 && (!i.strips || i.freeQuantity))) {
        throw new ReviewRequired('Review loose or ambiguous quantities on ' + i.number + ' before correcting this batch.');
      }
      before -= i.quantity + i.freeQuantity;
      after -= quantity + i.freeQuantity;
      lines.push({ kind: i.kind, number: i.number, id: i.id, pack: i.pack, old: i.quantity,
        oldFree: i.freeQuantity, quantity, freeQuantity: i.freeQuantity });
    }
    const ledger = batch.stockLedger.reduce((sum, e) => sum + e.quantity, 0);
    if (batch.stockLedger.some(e => e.companyId !== companyId || e.itemId !== batch.itemId ||
        !['PURCHASE','SALE','PURCHASE_RETURN','ADJUSTMENT'].includes(e.entryType)) ||
        ledger !== batch.currentStock || (ledger !== before && ledger !== after) || after < 0 || after > 2147483647)
      throw new ReviewRequired('Stock history does not reconcile. Review opening balances, adjustments and linked bills before correcting this batch.');
    const preview = { medicine: batch.item.name, batch: batch.batchNumber, factor, current: ledger, after, lines,
      priorAdjustment: ledger - before };
    const token = createHash('sha256').update(JSON.stringify(batch)).digest('hex');
    if (!confirmation) return { ...preview, token };
    if (confirmation.token !== token || confirmation.count !== after)
      throw new ReviewRequired('Stock changed or the physical count differs. Review this batch again.');
    for (const line of lines) {
      const where = { id: line.id };
      const data = { pack: '1*1', quantity: line.quantity };
      if (line.kind === 'Purchase')
        await tx.purchaseItem.update({ where, data: { ...data, freeQuantity: line.freeQuantity } });
      else if (line.kind === 'Sale')
        await tx.invoiceItem.update({ where, data: { ...data, strips: line.quantity } });
      else await tx.purchaseReturnItem.update({ where, data: { ...data, strips: line.quantity } });
    }
    await tx.batch.update({ where: { id: batch.id }, data: { conversionFactor: 1, currentStock: after } });
    await tx.stockLedger.create({ data: {
      companyId, itemId: batch.itemId, batchId: batch.id, createdBy: userId,
      entryType: 'ADJUSTMENT', quantity: after - ledger, unitPrice: batch.ptr,
      notes: 'Pack correction to 1*1 ' + JSON.stringify(preview)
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
    const result = await correctPack(req.company.id, req.user!.userId, req.params.lineId,
      req.body?.apply === true ? { token: req.body.token, count: req.body.count } : undefined);
    res.json(result);
  } catch (err) {
    res.status(409).json({ error: err instanceof ReviewRequired ? err.message : 'Correction unavailable. Reload the bill and review stock history.' });
  }
}
