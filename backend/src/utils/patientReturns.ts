import type { Prisma } from '@prisma/client';
import prisma from '../prisma.js';
import { parseFilterStartDate, parseFilterEndDate } from './dateUtils.js';

// Never repair historical entries on a read. Internal reversals are not patient refunds.
export function returnRows(companyId: string, startDate?: string, endDate?: string, limit?: number) {
  const whereClause: Prisma.StockLedgerWhereInput = {
    companyId,
    entryType: 'SALE_RETURN',
    NOT: [
      { notes: { contains: 'Reversal for Edited Sales Invoice' } },
      { notes: { contains: 'Invoice Edit Revision' } },
      { notes: { contains: 'Reversal for Cancelled Sales Invoice' } },
    ],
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

  return prisma.stockLedger.findMany({
    where: whereClause,
    include: {
      item: { select: { id: true, name: true, sku: true, unit: true, conversionFactor: true } },
      batch: {
        select: {
          id: true,
          batchNumber: true,
          expiryDate: true,
          mrp: true,
          ptr: true,
          pts: true,
          currentStock: true,
          conversionFactor: true,
        },
      },
      user: {
        select: { id: true, username: true },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
}

export function formatReturns(ledgers: Awaited<ReturnType<typeof returnRows>>) {
  let totalRefundAmount = 0;
  let totalUnitsReturned = 0;

  const formattedReturns = ledgers
    .filter((l) => {
      // Double check to ensure internal invoice edit reversals are excluded
      if (!l.notes) return true;
      return (
        !l.notes.includes('Reversal for Edited') &&
        !l.notes.includes('Reversal for Cancelled') &&
        !l.notes.includes('Invoice Edit')
      );
    })
    .map((l) => {
      const factor = Math.max(1, l.batch?.conversionFactor ?? l.item.conversionFactor ?? 1);
      const units = Math.abs(l.quantity);
      totalUnitsReturned += units;

      let patientName = 'Cash Customer';
      let reason = 'Patient Return / Refund';
      let refundAmount = 0;
      let explicitZero = false;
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
            if (parsed.patientName) patientName = String(parsed.patientName);
            if (parsed.reason) reason = String(parsed.reason);
            if (parsed.refundAmount !== undefined) {
              refundAmount = Number(parsed.refundAmount);
              explicitZero = parsed.refundAmount === 0 || parsed.refundAmount === '0';
            }
            if (parsed.preDiscountRefund !== undefined) preDiscountRefund = Number(parsed.preDiscountRefund);
            if (parsed.discountPercent !== undefined) discountPercent = Number(parsed.discountPercent);
            if (parsed.totalDiscountPercent !== undefined)
              totalDiscountPercent = Number(parsed.totalDiscountPercent);
            if (parsed.strips !== undefined) strips = Number(parsed.strips);
            if (parsed.looseQty !== undefined) looseQty = Number(parsed.looseQty);
          } else {
            // Legacy format: "Patient Return (Patient Name): +X units (Refund ₹250.00)"
            const patientMatch =
              l.notes.match(/Patient Return \((.*?)\)/i) || l.notes.match(/Patient: (.*?)(?: \||\))/i);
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
      if (!explicitZero && (!refundAmount || refundAmount <= 0)) {
        const itemMrp = Number(l.batch?.mrp || l.unitPrice || 0);
        refundAmount = Math.round((strips * itemMrp + looseQty * (itemMrp / factor)) * 100) / 100;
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
        createdByUser: l.user?.username || 'Staff',
      };
    });
  return { formattedReturns, totalRefundAmount, totalUnitsReturned };
}
