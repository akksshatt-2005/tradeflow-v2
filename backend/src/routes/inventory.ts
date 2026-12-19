import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireCompany, CompanyScopedRequest } from '../middleware/company.js';
import prisma from '../prisma.js';
import { parseFilterStartDate, parseFilterEndDate } from '../utils/dateUtils.js';


const router = Router();

// Require auth and company access
router.use(requireAuth);
router.use(requireCompany);

/**
 * GET /inventory/summary
 * Real-time valuation, total SKUs, active batches, near-expiry count, and expired count
 */
router.get('/summary', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const now = new Date();
  const ninetyDaysLater = new Date();
  ninetyDaysLater.setDate(now.getDate() + 90);

  try {
    const [totalItems, batches] = await Promise.all([
      prisma.item.count({ where: { companyId } }),
      prisma.batch.findMany({
        where: {
          companyId,
          currentStock: { gt: 0 }
        },
        select: {
          currentStock: true, conversionFactor: true, ptr: true, mrp: true, expiryDate: true,
          item: {
            select: { conversionFactor: true }
          }
        }
      })
    ]);

    let totalStockUnits = 0;
    let totalStockValueCost = 0; // based on PTR
    let totalStockValueRetail = 0; // based on MRP
    let nearExpiryCount = 0;
    let expiredCount = 0;

    batches.forEach(b => {
      const factor = Math.max(1, b.conversionFactor ?? b.item.conversionFactor ?? 1);
      totalStockUnits += b.currentStock;
      totalStockValueCost += (b.currentStock / factor) * Number(b.ptr);
      totalStockValueRetail += (b.currentStock / factor) * Number(b.mrp);

      const exp = new Date(b.expiryDate);
      if (exp < now) {
        expiredCount++;
      } else if (exp <= ninetyDaysLater) {
        nearExpiryCount++;
      }
    });

    res.status(200).json({
      totalMedicines: totalItems,
      activeBatches: batches.length,
      totalUnitsInStock: totalStockUnits,
      stockValueAtCost: Math.round(totalStockValueCost * 100) / 100,
      stockValueAtRetail: Math.round(totalStockValueRetail * 100) / 100,
      nearExpiryCount,
      expiredCount,
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    console.error('Error fetching inventory summary:', error);
    res.status(500).json({ error: 'Failed to fetch inventory summary' });
  }
});

/**
 * GET /inventory/expiring
 * Batches expiring in next 90 days or already expired
 */
router.get('/expiring', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const ninetyDaysLater = new Date();
  ninetyDaysLater.setDate(ninetyDaysLater.getDate() + 90);

  try {
    const batches = await prisma.batch.findMany({
      where: {
        companyId,
        currentStock: { gt: 0 },
        expiryDate: { lte: ninetyDaysLater }
      },
      include: {
        item: {
          select: { id: true, sku: true, name: true, unit: true, genericName: true, conversionFactor: true }
        }
      },
      orderBy: {
        expiryDate: 'asc'
      }
    });

    const now = new Date();
    const formatted = batches.map(b => {
      const exp = new Date(b.expiryDate);
      const diffTime = exp.getTime() - now.getTime();
      const daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      const factor = Math.max(1, b.conversionFactor ?? b.item.conversionFactor ?? 1);

      return {
        batchId: b.id,
        itemId: b.item.id,
        medicineName: b.item.name,
        genericName: b.item.genericName,
        sku: b.item.sku,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate.toISOString(),
        daysRemaining,
        isExpired: daysRemaining <= 0,
        currentStock: b.currentStock,
        conversionFactor: factor,
        unit: b.item.unit,
        mrp: Number(b.mrp),
        ptr: Number(b.ptr)
      };
    });

    res.status(200).json({ expiringBatches: formatted });
  } catch (error: any) {
    console.error('Error fetching expiring inventory:', error);
    res.status(500).json({ error: 'Failed to fetch expiring inventory' });
  }
});

/**
 * GET /inventory/batches
 * List or search all batches in the company with stock, pricing, and item details
 */
router.get('/batches', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  try {
    const where: any = { companyId };
    if (search) {
      where.OR = [
        { batchNumber: { contains: search, mode: 'insensitive' } },
        { item: { name: { contains: search, mode: 'insensitive' } } },
        { item: { sku: { contains: search, mode: 'insensitive' } } }
      ];
    }

    const batches = await prisma.batch.findMany({
      where,
      include: {
        item: {
          select: { id: true, sku: true, name: true, unit: true, genericName: true, conversionFactor: true }
        }
      },
      orderBy: [
        { currentStock: 'desc' },
        { expiryDate: 'asc' }
      ]
    });

    const formatted = batches.map(b => ({
      id: b.id,
      batchId: b.id,
      itemId: b.item.id,
      medicineName: b.item.name,
      genericName: b.item.genericName,
      sku: b.item.sku,
      batchNumber: b.batchNumber,
      expiryDate: b.expiryDate.toISOString(),
      currentStock: b.currentStock,
      conversionFactor: b.conversionFactor ?? b.item.conversionFactor ?? 1,
      unit: b.item.unit,
      mrp: Number(b.mrp),
      ptr: Number(b.ptr),
      pts: Number(b.pts)
    }));

    res.status(200).json({ batches: formatted });
  } catch (error: any) {
    console.error('Error fetching inventory batches:', error);
    res.status(500).json({ error: 'Failed to fetch inventory batches' });
  }
});

/**
 * GET /inventory/ledger
 * Append-only stock ledger audit history
 */
router.get('/ledger', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));

  try {
    const entries = await prisma.stockLedger.findMany({
      where: { companyId },
      include: {
        item: { select: { name: true, sku: true, unit: true } },
        batch: { select: { batchNumber: true, expiryDate: true } },
        user: { select: { username: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: limit
    });

    const formatted = entries.map(e => ({
      id: e.id,
      medicineName: e.item.name,
      sku: e.item.sku,
      batchNumber: e.batch.batchNumber,
      entryType: e.entryType,
      quantity: e.quantity,
      unitPrice: Number(e.unitPrice),
      referenceId: e.referenceId,
      notes: e.notes,
      performedBy: e.user.username,
      createdAt: e.createdAt.toISOString()
    }));

    res.status(200).json({ ledger: formatted });
  } catch (error: any) {
    console.error('Error fetching stock ledger:', error);
    res.status(500).json({ error: 'Failed to fetch stock ledger' });
  }
});

/**
 * GET /inventory/patient-returns
 * Fetch patient medicine return records with date range filtering and financial aggregates
 */
router.get('/patient-returns', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const { startDate, endDate, search, limit = '200' } = req.query as {
    startDate?: string;
    endDate?: string;
    search?: string;
    limit?: string;
  };

  try {
    // 1. One-time clean up / reclassify historical internal invoice edit/cancel reversals from SALE_RETURN to ADJUSTMENT
    await prisma.stockLedger.updateMany({
      where: {
        companyId,
        entryType: 'SALE_RETURN',
        OR: [
          { notes: { contains: 'Reversal for Edited Sales Invoice' } },
          { notes: { contains: 'Invoice Edit Revision' } },
          { notes: { contains: 'Reversal for Cancelled Sales Invoice' } }
        ]
      },
      data: {
        entryType: 'ADJUSTMENT'
      }
    }).catch(e => console.warn('Ledger reclassification cleanup error:', e));

    const whereClause: any = {
      companyId,
      entryType: 'SALE_RETURN',
      NOT: [
        { notes: { contains: 'Reversal for Edited Sales Invoice' } },
        { notes: { contains: 'Invoice Edit Revision' } },
        { notes: { contains: 'Reversal for Cancelled Sales Invoice' } }
      ]
    };

    if (startDate || endDate) {
      whereClause.createdAt = {};
      const parsedStart = parseFilterStartDate(startDate);
      if (parsedStart) {
        whereClause.createdAt.gte = parsedStart;
      }
      const parsedEnd = parseFilterEndDate(endDate);
      if (parsedEnd) {
        whereClause.createdAt.lte = parsedEnd;
      }
    }

    const ledgers = await prisma.stockLedger.findMany({
      where: whereClause,
      include: {
        item: { select: { id: true, name: true, sku: true, unit: true, conversionFactor: true } },
        batch: { select: { id: true, batchNumber: true, expiryDate: true, mrp: true, ptr: true, pts: true, currentStock: true, conversionFactor: true } },
        user: {
          select: { id: true, username: true }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(1000, parseInt(limit) || 200)
    });

    let totalRefundAmount = 0;
    let totalUnitsReturned = 0;

    const formattedReturns = ledgers
      .filter(l => {
        // Double check to ensure internal invoice edit reversals are excluded
        if (!l.notes) return true;
        return !l.notes.includes('Reversal for Edited') && !l.notes.includes('Reversal for Cancelled') && !l.notes.includes('Invoice Edit');
      })
      .map(l => {
        const factor = l.batch?.conversionFactor ?? l.item.conversionFactor ?? 1;
        const units = Math.abs(l.quantity);
        totalUnitsReturned += units;

        let patientName = 'Cash Customer';
        let reason = 'Patient Return / Refund';
        let refundAmount = 0;
        let preDiscountRefund: number | undefined = undefined;
        let discountPercent = 0;
        let totalDiscountPercent = 0;
        let strips = Math.floor(units / factor);
        let looseQty = units % factor;

        // Extract details from notes if structured or legacy
        if (l.notes) {
          try {
            if (l.notes.startsWith('{') && l.notes.endsWith('}')) {
              const parsed = JSON.parse(l.notes);
              if (parsed.patientName) patientName = parsed.patientName;
              if (parsed.reason) reason = parsed.reason;
              if (parsed.refundAmount !== undefined) refundAmount = Number(parsed.refundAmount);
              if (parsed.preDiscountRefund !== undefined) preDiscountRefund = Number(parsed.preDiscountRefund);
              if (parsed.discountPercent !== undefined) discountPercent = Number(parsed.discountPercent);
              if (parsed.totalDiscountPercent !== undefined) totalDiscountPercent = Number(parsed.totalDiscountPercent);
              if (parsed.strips !== undefined) strips = Number(parsed.strips);
              if (parsed.looseQty !== undefined) looseQty = Number(parsed.looseQty);
            } else {
              // Legacy format: "Patient Return (Patient Name): +X units (Refund ₹250.00)"
              const patientMatch = l.notes.match(/Patient Return \((.*?)\)/i) || l.notes.match(/Patient: (.*?)(?: \||\))/i);
              if (patientMatch && patientMatch[1]) patientName = patientMatch[1].trim();

              const refundMatch = l.notes.match(/Refund ₹?([0-9.]+)/i);
              if (refundMatch && refundMatch[1]) {
                refundAmount = parseFloat(refundMatch[1]);
              }

              const reasonMatch = l.notes.match(/Reason: (.*?)(?: \||\))/i);
              if (reasonMatch && reasonMatch[1]) {
                reason = reasonMatch[1].trim();
              } else if (!l.notes.startsWith('Patient Return')) {
              reason = l.notes;
            }
          }
        } catch {
          reason = l.notes || reason;
        }
      }

      // If refundAmount was not explicitly parsed, fallback to MRP-based calculation
      if (!refundAmount || refundAmount <= 0) {
        const itemMrp = Number(l.batch?.mrp || l.unitPrice || 0);
        refundAmount = Math.round(((strips * itemMrp) + (looseQty * (itemMrp / factor))) * 100) / 100;
        if (refundAmount <= 0 && l.unitPrice) {
          refundAmount = Math.round(Number(l.unitPrice) * units * 100) / 100;
        }
      }

      totalRefundAmount += refundAmount;

      return {
        id: l.id,
        voucherNumber: l.referenceId || `RET-${l.createdAt.getFullYear()}-${l.id.slice(0, 6).toUpperCase()}`,
        createdAt: l.createdAt.toISOString(),
        itemId: l.itemId,
        medicineName: l.item.name,
        sku: l.item.sku,
        unit: l.item.unit,
        conversionFactor: factor,
        batchId: l.batchId,
        batchNumber: l.batch?.batchNumber || 'N/A',
        expiryDate: l.batch?.expiryDate ? l.batch.expiryDate.toISOString().split('T')[0] : null,
        mrp: Number(l.batch?.mrp || 0),
        ptr: Number(l.batch?.ptr || l.batch?.pts || 0),
        pts: Number(l.batch?.pts || 0),
        currentStock: l.batch?.currentStock ?? 0,
        unitsReturned: units,
        strips,
        looseQty,
        discountPercent,
        totalDiscountPercent,
        preDiscountRefund: preDiscountRefund !== undefined ? preDiscountRefund : refundAmount,
        refundAmount,
        patientName,
        reason,
        rawNotes: l.notes,
        createdByUser: l.user?.username || 'Staff'
      };
    });

    const filtered = search
      ? formattedReturns.filter(r =>
          r.medicineName.toLowerCase().includes(search.toLowerCase()) ||
          r.patientName.toLowerCase().includes(search.toLowerCase()) ||
          r.batchNumber.toLowerCase().includes(search.toLowerCase()) ||
          r.voucherNumber.toLowerCase().includes(search.toLowerCase()) ||
          r.reason.toLowerCase().includes(search.toLowerCase())
        )
      : formattedReturns;

    res.status(200).json({
      success: true,
      returns: filtered,
      summary: {
        totalReturnsCount: filtered.length,
        totalRefundAmount: Math.round(totalRefundAmount * 100) / 100,
        totalUnitsReturned
      }
    });
  } catch (error: any) {
    console.error('Error fetching patient returns:', error);
    res.status(500).json({ error: 'Failed to fetch patient returns log' });
  }
});

/**
 * DELETE /inventory/patient-returns/:voucherNumber
 * Deletes an erroneous patient return voucher, reverses the restored stock from the batches,
 * and removes the return ledger entries.
 */
router.delete('/patient-returns/:voucherNumber', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const { voucherNumber } = req.params;

  if (!voucherNumber) {
    res.status(400).json({ error: 'Return voucher number or ID is required' });
    return;
  }

  try {
    // Find all return entries associated with this voucher or ID
    const ledgers = await prisma.stockLedger.findMany({
      where: {
        companyId,
        entryType: 'SALE_RETURN',
        OR: [
          { referenceId: voucherNumber },
          { id: voucherNumber }
        ]
      },
      include: {
        batch: true,
        item: true
      }
    });

    if (ledgers.length === 0) {
      res.status(404).json({ error: `Patient return voucher "${voucherNumber}" not found` });
      return;
    }

    // Atomic transaction: reverse stock and delete return ledger entries
    const result = await prisma.$transaction(async (tx) => {
      // 1. Allow ledger cleanup in PostgreSQL session
      await tx.$executeRawUnsafe("SET LOCAL app.allow_ledger_cleanup = 'on';");

      const reversedItems: Array<{ medicineName: string; batchNumber: string; unitsDeducted: number }> = [];

      // 2. Decrement stock back from batches (reverse the return inward)
      for (const entry of ledgers) {
        if (entry.batchId && entry.quantity > 0) {
          await tx.batch.update({
            where: { id: entry.batchId },
            data: {
              currentStock: { decrement: entry.quantity }
            }
          });
          reversedItems.push({
            medicineName: entry.item?.name || 'Medicine',
            batchNumber: entry.batch?.batchNumber || 'N/A',
            unitsDeducted: entry.quantity
          });
        }
      }

      // 3. Delete the stockLedger records
      const ledgerIds = ledgers.map(l => l.id);
      await tx.stockLedger.deleteMany({
        where: {
          id: { in: ledgerIds }
        }
      });

      return { reversedItems, count: ledgers.length };
    });

    res.status(200).json({
      success: true,
      message: `Successfully deleted return voucher "${voucherNumber}". ${result.reversedItems.length} medicine(s) stock reversed.`,
      voucherNumber,
      reversedItems: result.reversedItems
    });
  } catch (error: any) {
    console.error(`Error deleting patient return voucher ${voucherNumber}:`, error);
    res.status(500).json({ error: error.message || 'Failed to delete patient return voucher' });
  }
});

interface PreparedReturnItem {
  batchId: string;
  itemId: string;
  medicineName: string;
  sku: string;
  batchNumber: string;
  expiryDate: string | null;
  unit: string;
  conversionFactor: number;
  strips: number;
  looseQty: number;
  unitsToAdd: number;
  unitRetailPrice: number;
  discountPercent: number;
  preDiscountRefund: number;
  calculatedRefund: number;
}

/**
 * Validates return items, computes per-item and total-level discounted refunds,
 * and distributes any total-level discount proportionally so ledger sums match grand total.
 */
async function preparePatientReturnItems(
  companyId: string,
  rawItemsList: Array<{
    batchId: string;
    strips?: number;
    looseQty?: number;
    quantity?: number;
    discountPercent?: number;
    refundAmount?: number;
  }>,
  totalDiscountPercentInput?: number,
  customTotalRefund?: number
): Promise<{
  processedItems: PreparedReturnItem[];
  totalDiscountPercent: number;
  finalGrandTotalRefund: number;
}> {
  const processedItems: PreparedReturnItem[] = [];

  for (const raw of rawItemsList) {
    if (!raw.batchId) {
      throw Object.assign(new Error('All returned items must specify a valid batch ID'), { statusCode: 400 });
    }

    const batch = await prisma.batch.findFirst({
      where: { id: raw.batchId, companyId },
      include: { item: true }
    });

    if (!batch) {
      throw Object.assign(new Error(`Batch ID "${raw.batchId}" not found in company`), { statusCode: 404 });
    }

    const factor = batch.conversionFactor ?? batch.item.conversionFactor ?? 1;
    const numStrips = Math.max(0, parseInt(String(raw.strips || 0)) || 0);
    const numLoose = Math.max(0, parseInt(String(raw.looseQty || 0)) || 0);
    const directQty = Math.max(0, parseInt(String(raw.quantity || 0)) || 0);
    const discountPercent = Math.max(0, Math.min(100, parseFloat(String(raw.discountPercent || 0)) || 0));

    const totalUnitsToAdd = (numStrips > 0 || numLoose > 0)
      ? (numStrips * factor) + numLoose
      : directQty;

    if (totalUnitsToAdd <= 0) {
      throw Object.assign(new Error(`Return quantity for "${batch.item.name}" must be greater than 0`), { statusCode: 400 });
    }

    const unitRetailPrice = Number(batch.mrp) > 0 ? Number(batch.mrp) : Number(batch.pts || 0);
    const grossPrice = (numStrips * unitRetailPrice) + (numLoose * (unitRetailPrice / factor));
    const defaultCalculatedRefund = Math.round((grossPrice - (grossPrice * (discountPercent / 100))) * 100) / 100;
    const preDiscountRefund = (raw.refundAmount !== undefined && raw.refundAmount !== null && Number(raw.refundAmount) >= 0 && String(raw.refundAmount).trim() !== '')
      ? Math.round(Number(raw.refundAmount) * 100) / 100
      : defaultCalculatedRefund;

    processedItems.push({
      batchId: batch.id,
      itemId: batch.itemId,
      medicineName: batch.item.name,
      sku: batch.item.sku,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate ? batch.expiryDate.toISOString().split('T')[0] : null,
      unit: batch.item.unit,
      conversionFactor: factor,
      strips: numStrips,
      looseQty: numLoose,
      unitsToAdd: totalUnitsToAdd,
      unitRetailPrice,
      discountPercent,
      preDiscountRefund,
      calculatedRefund: preDiscountRefund
    });
  }

  const totalDiscountPercent = Math.max(0, Math.min(100, parseFloat(String(totalDiscountPercentInput ?? 0)) || 0));
  const preDiscountSum = Math.round(processedItems.reduce((sum, itm) => sum + itm.preDiscountRefund, 0) * 100) / 100;
  const discountedTotal = Math.round((preDiscountSum - (preDiscountSum * (totalDiscountPercent / 100))) * 100) / 100;

  const finalGrandTotalRefund = (customTotalRefund !== undefined && customTotalRefund !== null && String(customTotalRefund).trim() !== '' && Number(customTotalRefund) >= 0)
    ? Math.round(Number(customTotalRefund) * 100) / 100
    : discountedTotal;

  // Distribute finalGrandTotalRefund proportionally across items so ledger sums match grand total
  if (preDiscountSum > 0 && Math.abs(finalGrandTotalRefund - preDiscountSum) > 0.001) {
    let allocated = 0;
    for (let i = 0; i < processedItems.length; i++) {
      if (i === processedItems.length - 1) {
        processedItems[i].calculatedRefund = Math.max(0, Math.round((finalGrandTotalRefund - allocated) * 100) / 100);
      } else {
        const share = Math.round(((processedItems[i].preDiscountRefund / preDiscountSum) * finalGrandTotalRefund) * 100) / 100;
        processedItems[i].calculatedRefund = share;
        allocated = Math.round((allocated + share) * 100) / 100;
      }
    }
  }

  return { processedItems, totalDiscountPercent, finalGrandTotalRefund };
}

/**
 * PUT /inventory/patient-returns/:voucherNumber
 * Atomically edits an existing patient return voucher: reverses old stock & ledger entries,
 * then inwards the updated medicines and writes updated ledger entries with the same voucherNumber & date.
 */
router.put('/patient-returns/:voucherNumber', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const { voucherNumber } = req.params;
  const {
    items,
    patientName,
    reason,
    totalDiscountPercent: totalDiscountInput,
    totalRefundAmount: customTotalRefund
  } = req.body;

  if (!voucherNumber) {
    res.status(400).json({ error: 'Return voucher number is required' });
    return;
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'At least one medicine item is required for patient return' });
    return;
  }

  try {
    const existingLedgers = await prisma.stockLedger.findMany({
      where: {
        companyId,
        entryType: 'SALE_RETURN',
        OR: [
          { referenceId: voucherNumber },
          { id: voucherNumber }
        ]
      },
      orderBy: { createdAt: 'asc' }
    });

    if (existingLedgers.length === 0) {
      res.status(404).json({ error: `Patient return voucher "${voucherNumber}" not found` });
      return;
    }

    const canonicalVoucherNo = existingLedgers[0].referenceId || voucherNumber;
    const originalCreatedAt = existingLedgers[0].createdAt;
    const finalPatientName = patientName?.trim() || 'Cash Customer';
    const finalReason = reason?.trim() || 'Patient Medicine Return';

    const { processedItems, totalDiscountPercent, finalGrandTotalRefund } = await preparePatientReturnItems(
      companyId,
      items,
      totalDiscountInput,
      customTotalRefund
    );

    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL app.allow_ledger_cleanup = 'on';");

      // 1. Reverse old stock inward
      for (const oldEntry of existingLedgers) {
        if (oldEntry.batchId && oldEntry.quantity > 0) {
          await tx.batch.update({
            where: { id: oldEntry.batchId },
            data: { currentStock: { decrement: oldEntry.quantity } }
          });
        }
      }

      // 2. Delete old ledger entries
      await tx.stockLedger.deleteMany({
        where: { id: { in: existingLedgers.map(l => l.id) } }
      });

      // 3. Inward updated stock and create updated ledger entries
      for (let i = 0; i < processedItems.length; i++) {
        const item = processedItems[i];
        await tx.batch.update({
          where: { id: item.batchId },
          data: { currentStock: { increment: item.unitsToAdd } }
        });

        const structuredPayload = {
          voucherNo: canonicalVoucherNo,
          patientName: finalPatientName,
          reason: finalReason,
          medicineName: item.medicineName,
          sku: item.sku,
          batchNumber: item.batchNumber,
          strips: item.strips,
          looseQty: item.looseQty,
          units: item.unitsToAdd,
          discountPercent: item.discountPercent,
          totalDiscountPercent,
          preDiscountRefund: item.preDiscountRefund,
          refundAmount: item.calculatedRefund,
          itemIndex: i + 1,
          totalItemsInReturn: processedItems.length
        };

        await tx.stockLedger.create({
          data: {
            companyId,
            itemId: item.itemId,
            batchId: item.batchId,
            entryType: 'SALE_RETURN',
            quantity: item.unitsToAdd,
            unitPrice: item.unitRetailPrice,
            referenceId: canonicalVoucherNo,
            notes: JSON.stringify(structuredPayload),
            createdBy: userId,
            createdAt: originalCreatedAt
          }
        });
      }
    });

    const totalUnitsRestored = processedItems.reduce((sum, itm) => sum + itm.unitsToAdd, 0);

    res.status(200).json({
      success: true,
      message: `Successfully updated return voucher ${canonicalVoucherNo}`,
      voucherNumber: canonicalVoucherNo,
      createdAt: originalCreatedAt.toISOString(),
      patientName: finalPatientName,
      reason: finalReason,
      totalDiscountPercent,
      totalItemsCount: processedItems.length,
      totalUnitsAdded: totalUnitsRestored,
      totalRefundAmount: finalGrandTotalRefund,
      items: processedItems.map(p => ({
        medicineName: p.medicineName,
        sku: p.sku,
        batchNumber: p.batchNumber,
        expiryDate: p.expiryDate,
        unit: p.unit,
        conversionFactor: p.conversionFactor,
        strips: p.strips,
        looseQty: p.looseQty,
        unitsAdded: p.unitsToAdd,
        mrp: p.unitRetailPrice,
        discountPercent: p.discountPercent,
        refundAmount: p.calculatedRefund
      }))
    });
  } catch (error: any) {
    console.error(`Error updating patient return voucher ${voucherNumber}:`, error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Failed to update patient return voucher' });
  }
});

/**
 * POST /inventory/quick-return
 * Multi-Item / 1-Click Patient Medicine Return & Stock Inward with audit logging
 */
router.post('/quick-return', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const {
    items, // Array of { batchId, strips, looseQty, quantity, refundAmount }
    batchId, // Single item fallback
    strips = 0,
    looseQty = 0,
    quantity = 0,
    refundAmount,
    patientName,
    reason,
    totalDiscountPercent: totalDiscountInput,
    totalRefundAmount: customTotalRefund
  } = req.body;

  // Normalize incoming payload to a list of return items
  const rawItemsList: Array<{
    batchId: string;
    strips?: number;
    looseQty?: number;
    quantity?: number;
    discountPercent?: number;
    refundAmount?: number;
  }> = Array.isArray(items) && items.length > 0
    ? items
    : (batchId ? [{ batchId, strips, looseQty, quantity, discountPercent: req.body.discountPercent, refundAmount }] : []);

  if (rawItemsList.length === 0) {
    res.status(400).json({ error: 'At least one medicine item is required for patient return' });
    return;
  }

  try {
    const returnVoucherNo = `RET-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    const finalPatientName = patientName?.trim() || 'Cash Customer';
    const finalReason = reason?.trim() || 'Patient Medicine Return';

    const { processedItems, totalDiscountPercent, finalGrandTotalRefund } = await preparePatientReturnItems(
      companyId,
      rawItemsList,
      totalDiscountInput,
      customTotalRefund
    );

    // Execute atomic transaction for all returned items
    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < processedItems.length; i++) {
        const item = processedItems[i];

        // 1. Increment batch stock
        await tx.batch.update({
          where: { id: item.batchId },
          data: {
            currentStock: { increment: item.unitsToAdd }
          }
        });

        // 2. Log immutable stock ledger audit entry
        const structuredPayload = {
          voucherNo: returnVoucherNo,
          patientName: finalPatientName,
          reason: finalReason,
          medicineName: item.medicineName,
          sku: item.sku,
          batchNumber: item.batchNumber,
          strips: item.strips,
          looseQty: item.looseQty,
          units: item.unitsToAdd,
          discountPercent: item.discountPercent,
          totalDiscountPercent,
          preDiscountRefund: item.preDiscountRefund,
          refundAmount: item.calculatedRefund,
          itemIndex: i + 1,
          totalItemsInReturn: processedItems.length
        };

        await tx.stockLedger.create({
          data: {
            companyId,
            itemId: item.itemId,
            batchId: item.batchId,
            entryType: 'SALE_RETURN',
            quantity: item.unitsToAdd,
            unitPrice: item.unitRetailPrice,
            referenceId: returnVoucherNo,
            notes: JSON.stringify(structuredPayload),
            createdBy: userId
          }
        });
      }
    });

    const totalUnitsRestored = processedItems.reduce((sum, itm) => sum + itm.unitsToAdd, 0);

    res.status(200).json({
      success: true,
      message: `Successfully returned ${processedItems.length} medicine(s) (${totalUnitsRestored} total units) under voucher ${returnVoucherNo}`,
      voucherNumber: returnVoucherNo,
      patientName: finalPatientName,
      reason: finalReason,
      totalDiscountPercent,
      totalItemsCount: processedItems.length,
      totalUnitsAdded: totalUnitsRestored,
      totalRefundAmount: finalGrandTotalRefund,
      items: processedItems.map(p => ({
        medicineName: p.medicineName,
        sku: p.sku,
        batchNumber: p.batchNumber,
        expiryDate: p.expiryDate,
        unit: p.unit,
        conversionFactor: p.conversionFactor,
        strips: p.strips,
        looseQty: p.looseQty,
        unitsAdded: p.unitsToAdd,
        mrp: p.unitRetailPrice,
        discountPercent: p.discountPercent,
        refundAmount: p.calculatedRefund
      }))
    });
  } catch (error: any) {
    console.error('Multi-item medicine return error:', error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Failed to process patient medicine return' });
  }
});

export default router;
