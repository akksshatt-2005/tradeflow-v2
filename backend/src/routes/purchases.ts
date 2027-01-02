import { packCorrection, packReport } from './packCorrection.js';
import { failure } from '../utils/logger.js';
import { purchaseReport } from './purchaseReport.js';
import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireCompany, CompanyScopedRequest } from '../middleware/company.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { requireActiveLicense } from '../middleware/licenseCheck.js';
import prisma from '../prisma.js';
import { generateUniqueItemSku } from '../utils/skuGenerator.js';
import { parseRecordDate, parseFilterStartDate, parseFilterEndDate } from '../utils/dateUtils.js';


export function parsePackingString(packStr?: string | null, defaultUnit = 'STRIP', defaultFactor = 10): { unit: string; conversionFactor: number } {
  if (!packStr || typeof packStr !== 'string') {
    return { unit: defaultUnit, conversionFactor: defaultFactor };
  }
  const clean = packStr.trim().toUpperCase();

  // Case 1: 1*10 or 1X10 or 1*15 or 1*4 or 1*5 or 10*10 or 1*1
  const multMatch = clean.match(/^(\d+)\s*[*xX×]\s*(\d+)(?:\s*([A-Z]+))?/);
  if (multMatch) {
    const factor = parseInt(multMatch[2]) || 1;
    // Standard format: 1*10 -> 10 tabs per strip
    // If format is 10*10 -> 10 tabs per strip (or 100 if box)
    let unit = multMatch[3] || defaultUnit;
    if (!multMatch[3]) {
      unit = factor === 1 ? 'BOTTLE' : 'STRIP';
    }
    return { unit, conversionFactor: factor > 0 ? factor : 1 };
  }

  // Case 2: 10 TAB or 15 CAP or 10'S or 10 TABLETS
  const singleMatch = clean.match(/^(\d+)\s*([A-Z]*)/);
  if (singleMatch) {
    const factor = parseInt(singleMatch[1]) || defaultFactor;
    let unit = singleMatch[2] || defaultUnit;
    if (unit.startsWith('TAB')) unit = 'STRIP';
    else if (unit.startsWith('CAP')) unit = 'STRIP';
    return { unit: unit || defaultUnit, conversionFactor: factor > 0 ? factor : 1 };
  }

  // Case 3: BOTTLE, VIAL, TUBE, SYRUP, DROP, AMP
  if (clean.includes('BOTTLE') || clean.includes('SYRUP') || clean.includes('SUSP') || clean.includes('ML')) {
    return { unit: 'BOTTLE', conversionFactor: 1 };
  }
  if (clean.includes('TUBE') || clean.includes('OINT') || clean.includes('CREAM') || clean.includes('GEL')) {
    return { unit: 'TUBE', conversionFactor: 1 };
  }
  if (clean.includes('VIAL') || clean.includes('INJ') || clean.includes('AMP')) {
    return { unit: 'VIAL', conversionFactor: 1 };
  }

  return { unit: defaultUnit, conversionFactor: defaultFactor };
}

/**
 * Parses standard Indian pharma bill quantity notation:
 * - "20" on a 1*10 strip -> 20 full strips = 200 base units (tablets), decimalPacks = 20
 * - "20.4" on a 1*10 strip -> 20 full strips + 4 loose tablets = 204 base units (tablets), decimalPacks = 20.4
 * - "0.4" or ".4" on a 1*10 strip -> 0 full strips + 4 loose tablets = 4 base units (tablets), decimalPacks = 0.4
 * - "5" on a 1*1 bottle -> 5 bottles = 5 base units, decimalPacks = 5
 */
export function parsePharmaQuantity(val: any, factor: number = 1): { strips: number; loose: number; totalBaseUnits: number; decimalPacks: number } {
  const cleanFactor = Math.max(1, factor || 1);
  if (val === null || val === undefined || val === '') {
    return { strips: 0, loose: 0, totalBaseUnits: 0, decimalPacks: 0 };
  }
  const str = String(val).trim();
  if (str === '' || isNaN(Number(str))) {
    return { strips: 0, loose: 0, totalBaseUnits: 0, decimalPacks: 0 };
  }

  if (cleanFactor <= 1) {
    const num = Math.max(0, parseFloat(str) || 0);
    const intUnits = Math.round(num);
    return { strips: intUnits, loose: 0, totalBaseUnits: intUnits, decimalPacks: num };
  }

  if (str.includes('.')) {
    const parts = str.split('.');
    const strips = Math.max(0, parseInt(parts[0], 10) || 0);
    let loose = 0;
    if (parts.length > 1 && parts[1]) {
      loose = Math.max(0, parseInt(parts[1], 10) || 0);
    }
    const totalBaseUnits = (strips * cleanFactor) + loose;
    const decimalPacks = strips + (loose / cleanFactor);
    return { strips, loose, totalBaseUnits, decimalPacks };
  } else {
    const strips = Math.max(0, parseInt(str, 10) || 0);
    const totalBaseUnits = strips * cleanFactor;
    return { strips, loose: 0, totalBaseUnits, decimalPacks: strips };
  }
}

/**
 * Safely parses any pharma expiry date input into a valid Date object.
 * Handles formats like: "MM/YY", "MM/YYYY", "YYYY-MM-DD", "YYYY-MM", or swapped/numeric forms.
 * Guarantees never returning Invalid Date.
 */
export function safeParseExpiryDate(rawExpiry: any): Date {
  if (!rawExpiry) {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d;
  }
  if (rawExpiry instanceof Date && !isNaN(rawExpiry.getTime())) {
    return rawExpiry;
  }
  const str = String(rawExpiry).trim();

  // Format MM/YY or MM/YYYY
  if (/^\d{1,2}\/\d{2,4}$/.test(str)) {
    const parts = str.split('/');
    let m = parseInt(parts[0], 10) || 12;
    let y = parseInt(parts[1], 10) || (new Date().getFullYear() + 2);
    if (m > 12 && y <= 12) {
      const tmp = m;
      m = y;
      y = tmp;
    } else if (m === 20 && y > 20) {
      y = 2000 + (y % 100);
      m = 12;
    } else if (m > 12) {
      m = 12;
    }
    if (y < 100) y += 2000;
    m = Math.max(1, Math.min(12, m));
    const lastDay = new Date(y, m, 0).getDate();
    return new Date(Date.UTC(y, m - 1, lastDay, 12, 0, 0, 0));
  }

  // Format YYYY-MM-DD or YYYY-MM
  if (/^\d{4}-\d{1,2}(-\d{1,2})?$/.test(str)) {
    const parts = str.split('-');
    let y = parseInt(parts[0], 10) || (new Date().getFullYear() + 2);
    let m = parseInt(parts[1], 10) || 12;
    let d = parts[2] ? parseInt(parts[2], 10) : 0;
    if (m > 12 && y <= 12) {
      const tmp = m;
      m = y;
      y = tmp;
    } else if (m === 20 && y >= 2000) {
      m = 12;
    } else if (m > 12) {
      m = 12;
    }
    m = Math.max(1, Math.min(12, m));
    const lastDay = new Date(y, m, 0).getDate();
    const day = d > 0 ? Math.min(d, lastDay) : lastDay;
    return new Date(Date.UTC(y, m - 1, day, 12, 0, 0, 0));
  }

  // Fallback to standard Date parse
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed;
  }

  // If completely unparseable, default safely to 2 years in the future
  const defaultExp = new Date();
  defaultExp.setFullYear(defaultExp.getFullYear() + 2);
  return defaultExp;
}

function isValidPack(pack: unknown, factor: number, parsed: number) {
  if (!Number.isSafeInteger(factor) || factor < 1 || factor > 2147483647) return false;
  if (pack == null) return true;
  const label = String(pack).trim();
  if (!label) return false;
  // Existing labels can include a box count. Quantities always refer to strips.
  if (/^\d/.test(label)) {
    return /^(?:[1-9]\d*\s*[*xX×]\s*)?[1-9]\d*(?:\s*[A-Za-z]+|\s*\([^)]+\)|'[sS])?$/.test(label) && parsed === factor;
  }
  return parsed === factor;
}

class PackConflict extends Error {}

function checkBatchPack(batch: {batchNumber:string; conversionFactor:number|null; item:{conversionFactor:number}}, incoming:number) {
  const stored = batch.conversionFactor ?? batch.item.conversionFactor;
  if (stored !== incoming) {
    throw new PackConflict(`Batch ${batch.batchNumber} already uses 1×${stored}. Select the correct batch or enter a new batch for 1×${incoming}.`);
  }
}

const router = Router();

// Require auth and company access
router.use(requireAuth);
router.use(requireCompany);
router.post('/lines/:lineId/correct-pack', requireActiveLicense, packCorrection);
router.get('/pack-report', requireActiveLicense, packReport);
router.get('/report', purchaseReport);

/**
 * GET /purchases
 * List purchases with optional search and filters
 */
router.get('/', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  const supplierId = typeof req.query.supplierId === 'string' ? req.query.supplierId.trim() : '';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit as string) || 500));
  const skip = (page - 1) * limit;

  try {
    const where: any = { companyId };
    const paymentWhere: any = { companyId, paymentType: 'PAYMENT_OUT' };

    const parsedStart = parseFilterStartDate(startDate);
    const parsedEnd = parseFilterEndDate(endDate);
    if (parsedStart || parsedEnd) {
      where.purchaseDate = {};
      paymentWhere.paymentDate = {};
      if (parsedStart) {
        where.purchaseDate.gte = parsedStart;
        paymentWhere.paymentDate.gte = parsedStart;
      }
      if (parsedEnd) {
        where.purchaseDate.lte = parsedEnd;
        paymentWhere.paymentDate.lte = parsedEnd;
      }
    }

    if (status && ['PAID', 'PARTIAL', 'UNPAID'].includes(status)) {
      where.status = status;
    }

    if (supplierId) {
      where.supplierId = supplierId;
      paymentWhere.partyId = supplierId;
    }

    if (search) {
      where.OR = [
        { invoiceNumber: { contains: search, mode: 'insensitive' } },
        { supplier: { name: { contains: search, mode: 'insensitive' } } },
        { supplier: { mailTo: { contains: search, mode: 'insensitive' } } }
      ];
    }

    const [total, purchases, payments] = await Promise.all([
      prisma.purchase.count({ where }),
      prisma.purchase.findMany({
        where,
        include: {
          supplier: {
            select: { id: true, name: true, mailTo: true, phone: true, gstin: true, drugLicenseNo: true }
          },
          creator: {
            select: { id: true, username: true }
          },
          items: {
            include: {
              item: { select: { name: true, sku: true, unit: true } }
            }
          }
        },
        orderBy: [
          { purchaseDate: 'desc' },
          { createdAt: 'desc' }
        ],
        skip,
        take: limit
      }),
      prisma.payment.findMany({
        where: paymentWhere,
        include: {
          party: { select: { id: true, name: true, mailTo: true } },
          purchase: { select: { id: true, invoiceNumber: true } }
        },
        orderBy: [
          { paymentDate: 'desc' },
          { createdAt: 'desc' }
        ],
        take: 1000
      })
    ]);

    const formattedPayments = payments.map(pmt => ({
      id: pmt.id,
      voucherNo: pmt.voucherNo,
      amount: Number(pmt.amount),
      paymentDate: pmt.paymentDate.toISOString(),
      paymentMode: pmt.paymentMode,
      referenceNo: pmt.referenceNo,
      notes: pmt.notes,
      supplierName: pmt.party?.mailTo || pmt.party?.name || 'Supplier',
      purchaseId: pmt.purchaseId,
      purchaseInvoiceNumber: pmt.purchase?.invoiceNumber || null
    }));

    const totalPaidInPeriod = formattedPayments.reduce((s, p) => s + p.amount, 0);
    const cashPaidInPeriod = formattedPayments
      .filter(p => (p.paymentMode || '').toUpperCase() === 'CASH')
      .reduce((s, p) => s + p.amount, 0);
    const digitalPaidInPeriod = totalPaidInPeriod - cashPaidInPeriod;

    const formatted = purchases.map(p => ({
      id: p.id,
      invoiceNumber: p.invoiceNumber,
      purchaseDate: p.purchaseDate.toISOString(),
      dueDate: p.dueDate ? p.dueDate.toISOString() : null,
      paymentMode: p.paymentMode,
      subtotal: Number(p.subtotal),
      totalDiscount: Number(p.totalDiscount),
      taxableAmount: Number(p.taxableAmount),
      cgstAmount: Number(p.cgstAmount),
      sgstAmount: Number(p.sgstAmount),
      igstAmount: Number(p.igstAmount),
      roundOff: Number(p.roundOff),
      totalAmount: Number(p.totalAmount),
      paidAmount: Number(p.paidAmount),
      status: p.status,
      notes: p.notes,
      supplier: p.supplier,
      createdByUser: p.creator.username,
      itemsCount: p.items.length,
      createdAt: p.createdAt.toISOString()
    }));

    res.status(200).json({
      purchases: formatted,
      paymentsMade: formattedPayments,
      paymentsSummary: {
        count: formattedPayments.length,
        totalPaidAmount: Math.round(totalPaidInPeriod * 100) / 100,
        cashPaid: Math.round(cashPaidInPeriod * 100) / 100,
        digitalPaid: Math.round(digitalPaidInPeriod * 100) / 100
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error: any) {
    failure('Error listing purchases:', error);
    res.status(500).json({ error: 'Failed to list purchases' });
  }
});

/**
 * POST /purchases
 * Create atomic Inward Purchase Bill (Rule E & Strict ACID ledger)
 */
router.post('/', idempotencyMiddleware, requireActiveLicense, async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const {
    supplierId,
    invoiceNumber,
    purchaseDate,
    dueDate,
    paymentMode = 'CREDIT',
    paidAmount = 0,
    roundOff = 0,
    notes,
    items
  } = req.body;

  if (!supplierId) {
    res.status(400).json({ error: 'Supplier is required' });
    return;
  }

  if (!invoiceNumber || typeof invoiceNumber !== 'string' || invoiceNumber.trim().length === 0) {
    res.status(400).json({ error: 'Supplier Invoice / Bill number is required' });
    return;
  }

  if (!items || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Purchase bill must contain at least one medicine item' });
    return;
  }

  const cleanInvoiceNo = invoiceNumber.trim().toUpperCase();
  const parsedPurchaseDate = parseRecordDate(purchaseDate);
  const parsedDueDate = dueDate ? new Date(dueDate) : null;

  try {
    // Check supplier exists & belongs to company
    const supplier = await prisma.party.findFirst({
      where: { id: supplierId, companyId }
    });

    if (!supplier) {
      res.status(404).json({ error: 'Selected supplier not found in this company' });
      return;
    }

    // Check duplicate invoice from this supplier
    const existing = await prisma.purchase.findUnique({
      where: {
        companyId_supplierId_invoiceNumber: {
          companyId,
          supplierId,
          invoiceNumber: cleanInvoiceNo
        }
      }
    });

    if (existing) {
      res.status(409).json({ error: `Invoice "${cleanInvoiceNo}" from "${supplier.name}" has already been entered` });
      return;
    }

    // Calculate totals across items
    let subtotal = 0;
    let totalDiscount = 0;
    let taxableAmount = 0;
    let totalGstAmount = 0;

    const validatedItems: any[] = [];

    for (const rawItem of items) {
      const medName = (rawItem.medicineName || rawItem.itemName || rawItem.name || '').trim();
      if (!rawItem.itemId && !medName) {
        res.status(400).json({ error: 'Each item requires either a medicine ID or medicine name' });
        return;
      }

      if (!rawItem.batchNumber || !rawItem.expiryDate) {
        res.status(400).json({ error: `Batch number and expiry date are required for ${medName || 'each medicine'}` });
        return;
      }

      let itemRecord: any = null;
      if (rawItem.itemId) {
        itemRecord = await prisma.item.findFirst({
          where: { id: rawItem.itemId, companyId }
        });
      } else if (medName) {
        itemRecord = await prisma.item.findFirst({
          where: { name: { equals: medName, mode: 'insensitive' }, companyId }
        });
      }

      const defaultUnit = rawItem.unit || itemRecord?.unit || 'STRIP';
      const defaultFactor = rawItem.conversionFactor ? parseInt(rawItem.conversionFactor) : (itemRecord?.conversionFactor || (medName.toUpperCase().includes('SYRUP') || medName.toUpperCase().includes('BOTTLE') || medName.toUpperCase().includes('INJ') ? 1 : 10));

      const packStr = (rawItem.pack || itemRecord?.name || medName || '').trim();
      const parsedPack = parsePackingString(packStr, defaultUnit, defaultFactor);
      const factor = rawItem.conversionFactor
        ? Number(rawItem.conversionFactor)
        : (rawItem.pack ? parsedPack.conversionFactor : (itemRecord?.conversionFactor || parsedPack.conversionFactor));

      if (!isValidPack(rawItem.pack, factor, parsedPack.conversionFactor)) {
        res.status(400).json({error: `Check the pack size for batch ${rawItem.batchNumber}.`});
        return;
      }
      const parsedQty = parsePharmaQuantity(rawItem.quantity, factor);
      const parsedFree = parsePharmaQuantity(rawItem.freeQuantity, factor);

      if (parsedQty.totalBaseUnits <= 0) {
        res.status(400).json({ error: `Quantity must be greater than 0 for batch ${rawItem.batchNumber}` });
        return;
      }

      const ptr = parseFloat(rawItem.purchaseRate || rawItem.unitPrice || rawItem.rate || rawItem.ptr) || 0; // PTR
      const mrp = parseFloat(rawItem.mrp) || ptr;
      const pts = parseFloat(rawItem.pts) || mrp;
      const discountPct = Math.max(0, Math.min(100, parseFloat(rawItem.discountPercent) || 0));
      const gstRate = Number.isFinite(parseFloat(rawItem.gstRate)) ? parseFloat(rawItem.gstRate) : 5.0;

      const lineGross = parsedQty.decimalPacks * ptr;
      const lineDisc = (lineGross * discountPct) / 100;
      const lineTaxable = lineGross - lineDisc;
      const lineGst = (lineTaxable * gstRate) / 100;
      const lineTotal = lineTaxable + lineGst;

      subtotal += lineGross;
      totalDiscount += lineDisc;
      taxableAmount += lineTaxable;
      totalGstAmount += lineGst;

      validatedItems.push({
        itemId: rawItem.itemId || null,
        medicineName: medName,
        genericName: rawItem.genericName || rawItem.composition || null,
        manufacturer: rawItem.manufacturer || null,
        hsnCode: rawItem.hsnCode || '3004',
        pack: rawItem.pack || (factor > 1 ? `1*${factor}` : '1*1'),
        unit: rawItem.unit || parsedPack.unit || 'STRIP',
        conversionFactor: factor,
        sku: rawItem.sku || null,
        batchNumber: rawItem.batchNumber.trim().toUpperCase(),
        expiryDate: safeParseExpiryDate(rawItem.expiryDate),
        quantity: parsedQty.totalBaseUnits,
        freeQuantity: parsedFree.totalBaseUnits,
        purchaseRate: ptr,
        mrp,
        pts,
        discountPercent: discountPct,
        taxableValue: Math.round(lineTaxable * 100) / 100,
        gstRate,
        gstAmount: Math.round(lineGst * 100) / 100,
        totalAmount: Math.round(lineTotal * 100) / 100
      });
    }

    const numRoundOff = parseFloat(roundOff) || 0;
    const computedTotal = Math.round((taxableAmount + totalGstAmount + numRoundOff) * 100) / 100;
    const numPaid = Math.min(computedTotal, Math.max(0, parseFloat(paidAmount) || 0));

    let status = 'UNPAID';
    if (computedTotal > 0 && numPaid >= computedTotal) {
      status = 'PAID';
    } else if (numPaid > 0) {
      status = 'PARTIAL';
    }

    // Split GST into CGST & SGST (assume intra-state standard for now)
    const halfGst = Math.round((totalGstAmount / 2) * 100) / 100;

    // ATOMIC TRANSACTION: Inward Purchase, Batches creation/increment, Stock Ledger write, Party balance update
    const savedPurchase = await prisma.$transaction(async (tx) => {
      // 1. Create Purchase record
      const purchase = await tx.purchase.create({
        data: {
          companyId,
          supplierId,
          invoiceNumber: cleanInvoiceNo,
          purchaseDate: parsedPurchaseDate,
          dueDate: parsedDueDate,
          paymentMode,
          subtotal,
          totalDiscount,
          taxableAmount,
          cgstAmount: halfGst,
          sgstAmount: halfGst,
          igstAmount: 0,
          roundOff: numRoundOff,
          totalAmount: computedTotal,
          paidAmount: numPaid,
          status,
          notes: notes ? String(notes).trim() : null,
          createdBy: userId
        }
      });

      // 2. Process each item: Auto-catalog if needed, Batch upsert & Stock Ledger entry
      const locallyReservedSkus = new Set<string>();

      for (const item of validatedItems) {
        let targetItemId = item.itemId;

        // Verify itemId belongs to company if provided
        if (targetItemId) {
          const verifiedItem = await tx.item.findFirst({
            where: { id: targetItemId, companyId }
          });
          if (!verifiedItem) {
            targetItemId = null;
          } else {
            // Update manufacturer and genericName on the item if provided
            const updateData: any = {};
            if (item.genericName !== undefined && item.genericName !== null && item.genericName.trim() !== '') {
              updateData.genericName = item.genericName.trim();
            }
            if (item.manufacturer !== undefined && item.manufacturer !== null && item.manufacturer.trim() !== '') {
              updateData.manufacturer = item.manufacturer.trim();
            }
            if (Object.keys(updateData).length > 0) {
              await tx.item.update({
                where: { id: targetItemId },
                data: updateData
              });
            }
          }
        }

        // Auto-catalog medicine if itemId was not provided or invalid
        if (!targetItemId) {
          const cleanName = (item.medicineName || '').trim();
          let existingItem = await tx.item.findFirst({
            where: {
              companyId,
              name: { equals: cleanName, mode: 'insensitive' }
            }
          });

          if (!existingItem) {
            // Auto-detect unit and conversion factor from pack (e.g., "1*10", "1*5", "1*4", "10 TAB")
            const packStr = (item.pack || '').trim();
            const parsedPack = parsePackingString(packStr, item.unit || 'STRIP', item.conversionFactor ? parseInt(item.conversionFactor) : 10);
            const unit = (item.unit || parsedPack.unit || 'STRIP').trim().toUpperCase();
            const conversionFactor = item.conversionFactor ? Math.max(1, parseInt(item.conversionFactor)) : parsedPack.conversionFactor;

            const autoSku = await generateUniqueItemSku(tx, companyId, item.sku, locallyReservedSkus);

            existingItem = await tx.item.create({
              data: {
                companyId,
                sku: autoSku,
                name: cleanName,
                genericName: item.genericName?.trim() || null,
                manufacturer: item.manufacturer?.trim() || null,
                hsnCode: item.hsnCode?.trim() || '3004',
                gstRate: item.gstRate,
                unit: unit || 'STRIP',
                conversionFactor: conversionFactor > 0 ? conversionFactor : 1,
                minStockLevel: 0
              }
            });
          } else {
            // Update existing item with manufacturer and genericName if provided
            const updateData: any = {};
            if (item.genericName !== undefined && item.genericName !== null && item.genericName.trim() !== '') {
              updateData.genericName = item.genericName.trim();
            }
            if (item.manufacturer !== undefined && item.manufacturer !== null && item.manufacturer.trim() !== '') {
              updateData.manufacturer = item.manufacturer.trim();
            }
            if (Object.keys(updateData).length > 0) {
              await tx.item.update({
                where: { id: existingItem.id },
                data: updateData
              });
            }
          }

          targetItemId = existingItem.id;
        }

        const totalUnitsInward = item.quantity + item.freeQuantity;

        // Check if batch exists
        const existingBatch = await tx.batch.findUnique({
          include: { item: { select: { conversionFactor: true } } },
          where: {
            companyId_itemId_batchNumber: {
              companyId,
              itemId: targetItemId,
              batchNumber: item.batchNumber
            }
          }
        });

        let batch;
        if (existingBatch) {
          checkBatchPack(existingBatch, item.conversionFactor);
          // Increment stock on existing batch
          batch = await tx.batch.update({
            where: { id: existingBatch.id },
            data: {
              currentStock: { increment: totalUnitsInward },
              ptr: item.purchaseRate,
              mrp: item.mrp,
              pts: item.pts,
              expiryDate: item.expiryDate,
              conversionFactor: existingBatch.conversionFactor ?? item.conversionFactor
            }
          });
        } else {
          // Create new batch with inward stock
          batch = await tx.batch.create({
            data: {
              companyId,
              itemId: targetItemId,
              batchNumber: item.batchNumber,
              expiryDate: item.expiryDate,
              mrp: item.mrp,
              ptr: item.purchaseRate,
              pts: item.pts,
              currentStock: totalUnitsInward,
              conversionFactor: item.conversionFactor
            }
          });
        }

        // Create Purchase Item record
        await tx.purchaseItem.create({
          data: {
            purchaseId: purchase.id,
            itemId: targetItemId,
            batchId: batch.id,
            batchNumber: item.batchNumber,
            expiryDate: item.expiryDate,
            pack: item.pack || null,
            quantity: item.quantity,
            freeQuantity: item.freeQuantity,
            purchaseRate: item.purchaseRate,
            mrp: item.mrp,
            discountPercent: item.discountPercent,
            taxableValue: item.taxableValue,
            gstRate: item.gstRate,
            gstAmount: item.gstAmount,
            totalAmount: item.totalAmount
          }
        });

        // Write Append-Only Audit Entry in Stock Ledger (Rule E)
        await tx.stockLedger.create({
          data: {
            companyId,
            itemId: targetItemId,
            batchId: batch.id,
            entryType: 'PURCHASE',
            quantity: totalUnitsInward,
            unitPrice: item.purchaseRate,
            referenceId: purchase.id,
            notes: `Purchase Inward Bill #${cleanInvoiceNo}`,
            createdBy: userId
          }
        });
      }

      // 3. Update Supplier Outstanding Balance for unpaid amount
      const unpaidAmount = computedTotal - numPaid;
      if (unpaidAmount > 0) {
        await tx.party.update({
          where: { id: supplierId },
          data: {
            outstandingBalance: { increment: unpaidAmount }
          }
        });
      }

      // 4. Create initial Payment transaction voucher if paid amount was entered on creation
      if (numPaid > 0) {
        await tx.payment.create({
          data: {
            companyId,
            partyId: supplierId,
            purchaseId: purchase.id,
            voucherNo: `PAY-${cleanInvoiceNo}`,
            paymentType: 'PAYMENT_OUT',
            amount: numPaid,
            paymentDate: parsedPurchaseDate,
            paymentMode: String(paymentMode || 'CASH'),
            notes: notes ? String(notes).trim() : `Payment for Bill #${cleanInvoiceNo} (${paymentMode || 'CASH'})`,
            createdBy: userId
          }
        });
      }

      return purchase;
    }, { maxWait: 15000, timeout: 30000 });

    const resPaid = Number(savedPurchase.paidAmount);
    const resTotal = Number(savedPurchase.totalAmount);

    res.status(201).json({
      purchase: {
        id: savedPurchase.id,
        invoiceNumber: savedPurchase.invoiceNumber,
        totalAmount: resTotal,
        paidAmount: resPaid,
        balanceAmount: Math.max(0, resTotal - resPaid),
        status: savedPurchase.status,
        purchaseDate: savedPurchase.purchaseDate.toISOString()
      },
      message: 'Purchase bill recorded and stock inwarded successfully'
    });
  } catch (error: any) {
    if (error instanceof PackConflict) { res.status(409).json({error:error.message}); return; }
    failure('Error creating purchase bill:', error);
    res.status(500).json({ error: 'Failed to record purchase bill' });
  }
});

/**
 * PUT /purchases/:id
 * Edit an existing purchase inward bill — atomically reverses old inward stock via append-only PURCHASE_RETURN entries,
 * creates/updates batches and writes new PURCHASE entries, and updates the purchase bill.
 */
router.put('/:id', idempotencyMiddleware, async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const { id } = req.params;
  const {
    supplierId,
    purchaseDate,
    dueDate,
    paymentMode = 'CREDIT',
    paidAmount = 0,
    roundOff = 0,
    notes,
    items
  } = req.body;

  if (!items || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Purchase bill must contain at least one line item' });
    return;
  }

  try {
    const existingPurchase = await prisma.purchase.findFirst({
      where: { id, companyId },
      include: { items: true, payments: true }
    });

    if (!existingPurchase) {
      res.status(404).json({ error: 'Purchase bill not found' });
      return;
    }

    if (existingPurchase.status === 'CANCELLED') {
      res.status(400).json({ error: 'Cannot edit a purchase bill that has been cancelled' });
      return;
    }

    // Verify supplier
    const targetSupplierId = supplierId || existingPurchase.supplierId;
    const supplier = await prisma.party.findFirst({
      where: { id: targetSupplierId, companyId }
    });

    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found' });
      return;
    }

    // Validate and prepare new items
    let subtotal = 0;
    let totalDiscount = 0;
    let taxableAmount = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    const isInterState = supplier.stateCode && supplier.stateCode !== '07';
    const validatedItems: any[] = [];

    for (const rawItem of items) {
      const medName = (rawItem.medicineName || rawItem.name || '').trim();
      if (!rawItem.itemId && !medName) {
        res.status(400).json({ error: 'Each item requires either a medicine name or catalog selection' });
        return;
      }

      if (!rawItem.batchNumber || !rawItem.expiryDate) {
        res.status(400).json({ error: `Batch number and expiry date are required for ${medName || 'each medicine'}` });
        return;
      }

      let itemRecord: any = null;
      if (rawItem.itemId) {
        itemRecord = await prisma.item.findFirst({
          where: { id: rawItem.itemId, companyId }
        });
      } else if (medName) {
        itemRecord = await prisma.item.findFirst({
          where: { name: { equals: medName, mode: 'insensitive' }, companyId }
        });
      }

      const defaultUnit = rawItem.unit || itemRecord?.unit || 'STRIP';
      const defaultFactor = rawItem.conversionFactor ? parseInt(rawItem.conversionFactor) : (itemRecord?.conversionFactor || (medName.toUpperCase().includes('SYRUP') || medName.toUpperCase().includes('BOTTLE') || medName.toUpperCase().includes('INJ') ? 1 : 10));

      const packStr = (rawItem.pack || itemRecord?.name || medName || '').trim();
      const parsedPack = parsePackingString(packStr, defaultUnit, defaultFactor);
      const factor = rawItem.conversionFactor
        ? Number(rawItem.conversionFactor)
        : (rawItem.pack ? parsedPack.conversionFactor : (itemRecord?.conversionFactor || parsedPack.conversionFactor));

      if (!isValidPack(rawItem.pack, factor, parsedPack.conversionFactor)) {
        res.status(400).json({error: `Check the pack size for batch ${rawItem.batchNumber}.`});
        return;
      }
      const parsedQty = parsePharmaQuantity(rawItem.quantity, factor);
      const parsedFree = parsePharmaQuantity(rawItem.freeQuantity, factor);

      if (parsedQty.totalBaseUnits <= 0) {
        res.status(400).json({ error: `Quantity must be greater than 0 for ${medName || 'all items'}` });
        return;
      }

      const purchaseRate = parseFloat(rawItem.purchaseRate || rawItem.unitPrice || rawItem.rate || rawItem.ptr) || 0;
      const mrp = parseFloat(rawItem.mrp) || purchaseRate;
      const discountPct = Math.max(0, Math.min(100, parseFloat(rawItem.discountPercent) || 0));
      const gstRate = Number.isFinite(parseFloat(rawItem.gstRate)) ? parseFloat(rawItem.gstRate) : 5.0;

      const gross = parsedQty.decimalPacks * purchaseRate;
      const discount = (gross * discountPct) / 100;
      const lineTaxable = gross - discount;
      const gst = (lineTaxable * gstRate) / 100;
      const lineTotal = lineTaxable + gst;

      let lineCgst = 0;
      let lineSgst = 0;
      let lineIgst = 0;

      if (isInterState) {
        lineIgst = gst;
      } else {
        lineCgst = gst / 2;
        lineSgst = gst / 2;
      }

      subtotal += gross;
      totalDiscount += discount;
      taxableAmount += lineTaxable;
      cgstAmount += lineCgst;
      sgstAmount += lineSgst;
      igstAmount += lineIgst;

      const cleanBatch = String(rawItem.batchNumber).trim().toUpperCase();
      const parsedExpiry = safeParseExpiryDate(rawItem.expiryDate);

      validatedItems.push({
        itemId: rawItem.itemId || null,
        medicineName: medName,
        genericName: rawItem.genericName || null,
        manufacturer: rawItem.manufacturer || null,
        hsnCode: rawItem.hsnCode || '3004',
        batchNumber: cleanBatch,
        expiryDate: parsedExpiry,
        pack: rawItem.pack || (factor > 1 ? `1*${factor}` : '1*1'),
        unit: rawItem.unit || parsedPack.unit || 'STRIP',
        conversionFactor: factor,
        quantity: parsedQty.totalBaseUnits,
        freeQuantity: parsedFree.totalBaseUnits,
        purchaseRate,
        mrp,
        pts: parseFloat(rawItem.pts) || mrp,
        discountPercent: discountPct,
        taxableValue: Math.round(lineTaxable * 100) / 100,
        gstRate,
        gstAmount: Math.round(gst * 100) / 100,
        totalAmount: Math.round(lineTotal * 100) / 100
      });
    }

    const numRoundOff = parseFloat(roundOff) || 0;
    const computedTotal = Math.round((taxableAmount + cgstAmount + sgstAmount + igstAmount + numRoundOff) * 100) / 100;
    let numPaid: number;
    if (paidAmount !== undefined && paidAmount !== null && paidAmount !== '') {
      const parsed = parseFloat(String(paidAmount));
      numPaid = !isNaN(parsed) ? Math.max(0, parsed) : (paymentMode === 'CREDIT' ? 0 : computedTotal);
    } else {
      numPaid = paymentMode === 'CREDIT' ? 0 : computedTotal;
    }
    const finalPaid = Math.min(numPaid, computedTotal);
    const balanceAmount = Math.max(0, computedTotal - finalPaid);

    let status = 'UNPAID';
    if (computedTotal > 0 && balanceAmount <= 0) {
      status = 'PAID';
    } else if (finalPaid > 0) {
      status = 'PARTIAL';
    }

    const parsedPurchaseDate = parseRecordDate(purchaseDate, existingPurchase.purchaseDate);
    const parsedDueDate = dueDate ? new Date(dueDate) : null;

    // Pre-validate stock availability for edited/removed items
    for (const oldItem of existingPurchase.items) {
      const oldInwardUnits = oldItem.quantity + (oldItem.freeQuantity || 0);
      const oldBatch = await prisma.batch.findUnique({ where: { id: oldItem.batchId }, include: { item: true } });
      if (!oldBatch) continue;

      // Find matching item in updated items for the same batch
      const matchingNewItem = validatedItems.find(v => v.batchNumber === oldBatch.batchNumber && (v.itemId === oldItem.itemId || !v.itemId));
      const newInwardUnits = matchingNewItem ? (matchingNewItem.quantity + matchingNewItem.freeQuantity) : 0;
      const netReduction = oldInwardUnits - newInwardUnits;

      if (netReduction > 0 && oldBatch.currentStock < netReduction) {
        const factor = oldBatch.conversionFactor ?? oldBatch.item?.conversionFactor ?? 1;
        const availableStrips = Math.floor(oldBatch.currentStock / factor);
        const reductionStrips = Math.floor(netReduction / factor);
        res.status(400).json({
          error: `Cannot reduce quantity for batch "${oldBatch.batchNumber}" of "${oldBatch.item.name}": Available stock is ${oldBatch.currentStock} units (${availableStrips} strips), but reduction is ${netReduction} units (${reductionStrips} strips). Some stock has already been sold or returned.`
        });
        return;
      }
    }

    // Execute atomic update with append-only reversing and fresh entries
    const updatedPurchase = await prisma.$transaction(async (tx) => {
      // 1. REVERSE OLD ITEMS STOCK VIA COMPENSATING PURCHASE_RETURN ENTRIES
      for (const oldItem of existingPurchase.items) {
        const oldInwardUnits = oldItem.quantity + (oldItem.freeQuantity || 0);

        // Deduct old inward units from batch
        const oldBatch = await tx.batch.findUnique({ where: { id: oldItem.batchId } });
        if (oldBatch) {
          await tx.batch.update({
            where: { id: oldItem.batchId },
            data: { currentStock: { decrement: oldInwardUnits } }
          });
        }

        // Write append-only compensating reversal
        await tx.stockLedger.create({
          data: {
            companyId,
            itemId: oldItem.itemId,
            batchId: oldItem.batchId,
            entryType: 'PURCHASE_RETURN',
            quantity: -oldInwardUnits,
            unitPrice: oldItem.purchaseRate,
            referenceId: existingPurchase.id,
            notes: `Reversal for Edited Purchase Bill #${existingPurchase.invoiceNumber} (-${oldInwardUnits} units reversed)`,
            createdBy: userId
          }
        });
      }

      // Revert old supplier balance if previous purchase had unpaid balance
      const oldTotal = Number(existingPurchase.totalAmount);
      const oldPaid = Number(existingPurchase.paidAmount);
      const oldUnpaid = Math.max(0, oldTotal - oldPaid);
      if (oldUnpaid > 0) {
        await tx.party.update({
          where: { id: existingPurchase.supplierId },
          data: { outstandingBalance: { decrement: oldUnpaid } }
        });
      }

      // 2. APPLY NEW INWARD STOCK & WRITE NEW PURCHASE LEDGER ENTRIES
      const createdItemsWithBatch: any[] = [];
      const locallyReservedSkus = new Set<string>();

      for (const item of validatedItems) {
        let targetItemId = item.itemId;

        // Verify itemId belongs to company if provided
        if (targetItemId) {
          const verifiedItem = await tx.item.findFirst({
            where: { id: targetItemId, companyId }
          });
          if (!verifiedItem) {
            targetItemId = null;
          } else {
            // Update manufacturer and genericName on the item if provided
            const updateData: any = {};
            if (item.genericName !== undefined && item.genericName !== null && item.genericName.trim() !== '') {
              updateData.genericName = item.genericName.trim();
            }
            if (item.manufacturer !== undefined && item.manufacturer !== null && item.manufacturer.trim() !== '') {
              updateData.manufacturer = item.manufacturer.trim();
            }
            if (Object.keys(updateData).length > 0) {
              await tx.item.update({
                where: { id: targetItemId },
                data: updateData
              });
            }
          }
        }

        // Auto-catalog medicine if itemId was not provided or invalid
        if (!targetItemId) {
          const cleanName = (item.medicineName || '').trim();
          let existingItem = await tx.item.findFirst({
            where: {
              companyId,
              name: { equals: cleanName, mode: 'insensitive' }
            }
          });

          if (!existingItem) {
            const packStr = (item.pack || '').trim();
            const parsedPack = parsePackingString(packStr, item.unit || 'STRIP', item.conversionFactor ? parseInt(item.conversionFactor) : 10);
            const unit = (item.unit || parsedPack.unit || 'STRIP').trim().toUpperCase();
            const conversionFactor = item.conversionFactor ? Math.max(1, parseInt(item.conversionFactor)) : parsedPack.conversionFactor;

            const autoSku = await generateUniqueItemSku(tx, companyId, item.sku, locallyReservedSkus);

            existingItem = await tx.item.create({
              data: {
                companyId,
                sku: autoSku,
                name: cleanName,
                genericName: item.genericName?.trim() || null,
                manufacturer: item.manufacturer?.trim() || null,
                hsnCode: item.hsnCode?.trim() || '3004',
                gstRate: item.gstRate,
                unit: unit || 'STRIP',
                conversionFactor: conversionFactor > 0 ? conversionFactor : 1,
                minStockLevel: 0
              }
            });
          } else {
            // Update existing item with manufacturer and genericName if provided
            const updateData: any = {};
            if (item.genericName !== undefined && item.genericName !== null && item.genericName.trim() !== '') {
              updateData.genericName = item.genericName.trim();
            }
            if (item.manufacturer !== undefined && item.manufacturer !== null && item.manufacturer.trim() !== '') {
              updateData.manufacturer = item.manufacturer.trim();
            }
            if (Object.keys(updateData).length > 0) {
              await tx.item.update({
                where: { id: existingItem.id },
                data: updateData
              });
            }
          }

          targetItemId = existingItem.id;
        }

        const totalUnitsInward = item.quantity + item.freeQuantity;

        // Upsert Batch
        const existingBatch = await tx.batch.findUnique({
          include: { item: { select: { conversionFactor: true } } },
          where: {
            companyId_itemId_batchNumber: {
              companyId,
              itemId: targetItemId,
              batchNumber: item.batchNumber
            }
          }
        });

        let batch;
        if (existingBatch) {
          checkBatchPack(existingBatch, item.conversionFactor);
          batch = await tx.batch.update({
            where: { id: existingBatch.id },
            data: {
              currentStock: { increment: totalUnitsInward },
              expiryDate: item.expiryDate,
              mrp: item.mrp,
              ptr: item.purchaseRate,
              pts: item.pts,
              conversionFactor: existingBatch.conversionFactor ?? item.conversionFactor
            }
          });
        } else {
          batch = await tx.batch.create({
            data: {
              companyId,
              itemId: targetItemId,
              batchNumber: item.batchNumber,
              expiryDate: item.expiryDate,
              mrp: item.mrp,
              ptr: item.purchaseRate,
              pts: item.pts,
              currentStock: totalUnitsInward,
              conversionFactor: item.conversionFactor
            }
          });
        }

        createdItemsWithBatch.push({
          ...item,
          itemId: targetItemId,
          batchId: batch.id
        });

        // Write append-only new PURCHASE ledger entry
        await tx.stockLedger.create({
          data: {
            companyId,
            itemId: targetItemId,
            batchId: batch.id,
            entryType: 'PURCHASE',
            quantity: totalUnitsInward,
            unitPrice: item.purchaseRate,
            referenceId: existingPurchase.id,
            notes: `Purchase Inward Bill #${existingPurchase.invoiceNumber} [REVISED] (+${totalUnitsInward} units)`,
            createdBy: userId
          }
        });
      }

      // 3. REPLACE PURCHASE ITEMS
      await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });

      for (const item of createdItemsWithBatch) {
        await tx.purchaseItem.create({
          data: {
            purchaseId: id,
            itemId: item.itemId,
            batchId: item.batchId,
            pack: item.pack,
            batchNumber: item.batchNumber,
            expiryDate: item.expiryDate,
            quantity: item.quantity,
            freeQuantity: item.freeQuantity,
            purchaseRate: item.purchaseRate,
            mrp: item.mrp,
            discountPercent: item.discountPercent,
            taxableValue: item.taxableValue,
            gstRate: item.gstRate,
            gstAmount: item.gstAmount,
            totalAmount: item.totalAmount
          }
        });
      }

      // 4. UPDATE PURCHASE HEADER
      const revisionNote = `[REVISED on ${new Date().toISOString()}]`;
      const finalNotes = notes ? `${notes} ${revisionNote}` : (existingPurchase.notes ? `${existingPurchase.notes} ${revisionNote}` : revisionNote);

      const purchase = await tx.purchase.update({
        where: { id },
        data: {
          supplierId: targetSupplierId,
          purchaseDate: parsedPurchaseDate,
          dueDate: parsedDueDate,
          paymentMode,
          subtotal: Math.round(subtotal * 100) / 100,
          totalDiscount: Math.round(totalDiscount * 100) / 100,
          taxableAmount: Math.round(taxableAmount * 100) / 100,
          cgstAmount: Math.round(cgstAmount * 100) / 100,
          sgstAmount: Math.round(sgstAmount * 100) / 100,
          igstAmount: Math.round(igstAmount * 100) / 100,
          roundOff: numRoundOff,
          totalAmount: computedTotal,
          paidAmount: finalPaid,
          status,
          notes: finalNotes
        }
      });

      // 5. UPDATE NEW SUPPLIER OUTSTANDING BALANCE
      if (balanceAmount > 0) {
        await tx.party.update({
          where: { id: targetSupplierId },
          data: { outstandingBalance: { increment: balanceAmount } }
        });
      }

      // 5b. Synchronize payments table with finalPaid
      const linkedPayments = await tx.payment.findMany({
        where: { companyId, purchaseId: id },
        orderBy: { paymentDate: 'asc' }
      });
      const linkedTotal = linkedPayments.reduce((sum, p) => sum + Number(p.amount), 0);

      if (finalPaid > linkedTotal) {
        const diff = Math.round((finalPaid - linkedTotal) * 100) / 100;
        const count = linkedPayments.length;
        const vSuffix = count > 0 ? `-${count + 1}` : '';
        await tx.payment.create({
          data: {
            companyId,
            partyId: targetSupplierId,
            purchaseId: id,
            voucherNo: `PAY-${existingPurchase.invoiceNumber}${vSuffix}`,
            paymentType: 'PAYMENT_OUT',
            amount: diff,
            paymentDate: parsedPurchaseDate,
            paymentMode: String(paymentMode || 'CASH'),
            notes: `Payment for Bill #${existingPurchase.invoiceNumber} (${paymentMode || 'CASH'})`,
            createdBy: userId
          }
        });
      } else if (finalPaid < linkedTotal) {
        let excessToDeduct = Math.round((linkedTotal - finalPaid) * 100) / 100;
        const reversedPayments = [...linkedPayments].reverse();
        for (const pmt of reversedPayments) {
          if (excessToDeduct <= 0) break;
          const pmtAmt = Number(pmt.amount);
          if (pmtAmt <= excessToDeduct) {
            await tx.payment.delete({ where: { id: pmt.id } });
            excessToDeduct = Math.round((excessToDeduct - pmtAmt) * 100) / 100;
          } else {
            await tx.payment.update({
              where: { id: pmt.id },
              data: { amount: Math.round((pmtAmt - excessToDeduct) * 100) / 100 }
            });
            excessToDeduct = 0;
          }
        }
      }

      return purchase;
    }, { maxWait: 15000, timeout: 30000 });

    const resPaid = Number(updatedPurchase.paidAmount);
    const resTotal = Number(updatedPurchase.totalAmount);

    res.status(200).json({
      purchase: {
        id: updatedPurchase.id,
        invoiceNumber: updatedPurchase.invoiceNumber,
        totalAmount: resTotal,
        paidAmount: resPaid,
        balanceAmount: Math.max(0, resTotal - resPaid),
        status: updatedPurchase.status,
        purchaseDate: updatedPurchase.purchaseDate.toISOString()
      },
      message: 'Purchase bill updated and stock adjusted successfully'
    });
  } catch (error: any) {
    if (error instanceof PackConflict) { res.status(409).json({error:error.message}); return; }
    failure('Error updating purchase bill:', error);
    res.status(500).json({ error: 'Failed to update purchase bill' });
  }
});

/**
 * GET /purchases/:id
 * Get full purchase bill details
 */
router.get('/:id', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const { id } = req.params;

  try {
    const purchase = await prisma.purchase.findFirst({
      where: { id, companyId },
      include: {
        supplier: true,
        creator: { select: { username: true } },
        items: {
          include: {
            item: { select: { id: true, name: true, sku: true, unit: true, hsnCode: true, conversionFactor: true, genericName: true, manufacturer: true } },
            batch: { select: { id: true, conversionFactor: true } }
          }
        },
        payments: {
          orderBy: { paymentDate: 'desc' }
        }
      }
    });

    if (!purchase) {
      res.status(404).json({ error: 'Purchase bill not found' });
      return;
    }

    res.status(200).json({
      purchase: {
        id: purchase.id,
        invoiceNumber: purchase.invoiceNumber,
        purchaseDate: purchase.purchaseDate.toISOString(),
        dueDate: purchase.dueDate ? purchase.dueDate.toISOString() : null,
        paymentMode: purchase.paymentMode,
        subtotal: Number(purchase.subtotal),
        totalDiscount: Number(purchase.totalDiscount),
        taxableAmount: Number(purchase.taxableAmount),
        cgstAmount: Number(purchase.cgstAmount),
        sgstAmount: Number(purchase.sgstAmount),
        igstAmount: Number(purchase.igstAmount),
        roundOff: Number(purchase.roundOff),
        totalAmount: Number(purchase.totalAmount),
        paidAmount: Number(purchase.paidAmount),
        status: purchase.status,
        notes: purchase.notes,
        supplier: {
          ...purchase.supplier,
          creditLimit: Number(purchase.supplier.creditLimit),
          outstandingBalance: Number(purchase.supplier.outstandingBalance)
        },
        createdByUser: purchase.creator.username,
        items: purchase.items.map(i => ({
          id: i.id,
          itemId: i.itemId,
          medicineName: i.item.name,
          genericName: i.item.genericName,
          manufacturer: i.item.manufacturer,
          sku: i.item.sku,
          hsnCode: i.item.hsnCode,
          unit: i.item.unit,
          pack: i.pack,
          conversionFactor: parsePackingString(i.pack ?? '', i.item.unit, i.batch?.conversionFactor ?? i.item.conversionFactor).conversionFactor,
          batchNumber: i.batchNumber,
          expiryDate: i.expiryDate.toISOString(),
          quantity: i.quantity,
          freeQuantity: i.freeQuantity,
          purchaseRate: Number(i.purchaseRate),
          mrp: Number(i.mrp),
          discountPercent: Number(i.discountPercent),
          taxableValue: Number(i.taxableValue),
          gstRate: Number(i.gstRate),
          gstAmount: Number(i.gstAmount),
          totalAmount: Number(i.totalAmount)
        })),
        payments: (purchase.payments || []).map(p => ({
          id: p.id,
          voucherNo: p.voucherNo,
          paymentType: p.paymentType,
          amount: Number(p.amount),
          paymentDate: p.paymentDate.toISOString(),
          paymentMode: p.paymentMode,
          referenceNo: p.referenceNo,
          notes: p.notes,
          createdAt: p.createdAt.toISOString()
        })),
        createdAt: purchase.createdAt.toISOString()
      }
    });
  } catch (error: any) {
    failure('Error fetching purchase bill:', error);
    res.status(500).json({ error: 'Failed to fetch purchase details' });
  }
});

/**
 * POST /purchases/:id/payment
 * Record payment against a credit purchase bill
 */
router.post('/:id/payment', idempotencyMiddleware, async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const { id } = req.params;
  const { paymentAmount, amount, paymentDate, paymentMode = 'CASH', referenceNo, notes } = req.body;

  const numPayment = parseFloat(paymentAmount !== undefined ? paymentAmount : amount) || 0;
  if (numPayment <= 0) {
    res.status(400).json({ error: 'Payment amount must be greater than 0' });
    return;
  }

  try {
    const purchase = await prisma.purchase.findFirst({
      where: { id, companyId }
    });

    if (!purchase) {
      res.status(404).json({ error: 'Purchase bill not found' });
      return;
    }

    const currentPaid = Number(purchase.paidAmount);
    const total = Number(purchase.totalAmount);
    const balanceRemaining = total - currentPaid;

    if (balanceRemaining <= 0) {
      res.status(400).json({ error: 'This purchase bill is already fully paid' });
      return;
    }

    const actualPayment = Math.min(numPayment, balanceRemaining);
    const newPaid = currentPaid + actualPayment;
    const newStatus = newPaid >= total ? 'PAID' : 'PARTIAL';
    const effectivePaymentDate = paymentDate ? new Date(paymentDate) : new Date();

    await prisma.$transaction(async (tx) => {
      await tx.purchase.update({
        where: { id },
        data: {
          paidAmount: newPaid,
          status: newStatus
        }
      });

      // Reduce supplier outstanding balance
      await tx.party.update({
        where: { id: purchase.supplierId },
        data: {
          outstandingBalance: { decrement: actualPayment }
        }
      });

      // Generate distinct voucher number
      const existingPaymentsCount = await tx.payment.count({
        where: { companyId, purchaseId: purchase.id }
      });
      const voucherSuffix = existingPaymentsCount > 0 ? `-${existingPaymentsCount + 1}` : '';

      // Create permanent Payment transaction voucher
      await tx.payment.create({
        data: {
          companyId,
          partyId: purchase.supplierId,
          purchaseId: purchase.id,
          voucherNo: `PAY-${purchase.invoiceNumber}${voucherSuffix}`,
          paymentType: 'PAYMENT_OUT',
          amount: actualPayment,
          paymentDate: effectivePaymentDate,
          paymentMode: String(paymentMode || 'CASH'),
          referenceNo: referenceNo ? String(referenceNo).trim() : null,
          notes: notes ? String(notes).trim() : `Payment for Bill #${purchase.invoiceNumber} (${paymentMode || 'CASH'})`,
          createdBy: userId
        }
      });
    });

    res.status(200).json({
      purchase: {
        id: purchase.id,
        paidAmount: newPaid,
        totalAmount: total,
        balanceAmount: Math.max(0, total - newPaid),
        status: newStatus
      },
      paidAmount: newPaid,
      status: newStatus,
      paymentDate: effectivePaymentDate.toISOString(),
      message: `Payment of ₹${actualPayment.toFixed(2)} recorded successfully on ${effectivePaymentDate.toLocaleDateString('en-IN')}`
    });
  } catch (error: any) {
    failure('Error recording purchase payment:', error);
    res.status(500).json({ error: 'Failed to record payment' });
  }
});

/**
 * DELETE /purchases/payments/:paymentId
 * Voids/deletes a payment voucher, restores supplier outstanding balance, and synchronizes purchase paidAmount.
 */
router.delete('/payments/:paymentId', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const { paymentId } = req.params;

  try {
    const payment = await prisma.payment.findFirst({
      where: { id: paymentId, companyId }
    });

    if (!payment) {
      res.status(404).json({ error: 'Payment voucher not found' });
      return;
    }

    const paymentAmount = Number(payment.amount);

    await prisma.$transaction(async (tx) => {
      // 1. If linked to purchase, update purchase paidAmount & status
      if (payment.purchaseId) {
        const purchase = await tx.purchase.findUnique({
          where: { id: payment.purchaseId }
        });

        if (purchase) {
          const currentPaid = Number(purchase.paidAmount);
          const totalAmount = Number(purchase.totalAmount);
          const newPaid = Math.max(0, Math.round((currentPaid - paymentAmount) * 100) / 100);
          const newStatus = newPaid <= 0 ? 'UNPAID' : (newPaid >= totalAmount ? 'PAID' : 'PARTIAL');

          await tx.purchase.update({
            where: { id: purchase.id },
            data: {
              paidAmount: newPaid,
              status: newStatus
            }
          });
        }
      }

      // 2. Restore supplier outstanding balance
      if (payment.partyId) {
        await tx.party.update({
          where: { id: payment.partyId },
          data: {
            outstandingBalance: { increment: paymentAmount }
          }
        });
      }

      // 3. Delete the payment voucher
      await tx.payment.delete({
        where: { id: payment.id }
      });
    });

    res.status(200).json({
      message: `Payment voucher #${payment.voucherNo} of ₹${paymentAmount.toFixed(2)} voided successfully`,
      deletedPaymentId: paymentId
    });
  } catch (error: any) {
    failure('Error voiding payment:', error);
    res.status(500).json({ error: 'Failed to void payment voucher' });
  }
});

/**
 * Helper to validate stock and cancel a purchase bill.
 * Prevents cancellation if stock has already been consumed/returned via Credit Notes or Sales Invoices.
 */
async function cancelPurchaseBill(purchase: any, companyId: string, userId: string) {
  // Pre-validate that all batches have sufficient stock to reverse
  for (const pItem of purchase.items) {
    const totalInwardUnits = pItem.quantity + (pItem.freeQuantity || 0);
    const batch = await prisma.batch.findUnique({
      where: { id: pItem.batchId },
      include: { item: true }
    });

    if (batch && batch.currentStock < totalInwardUnits) {
      // Find active Credit Notes (Purchase Returns)
      const activeReturns = await prisma.purchaseReturnItem.findMany({
        where: { batchId: pItem.batchId },
        include: { purchaseReturn: true }
      });

      // Find active Sales Invoices
      const activeInvoices = await prisma.invoiceItem.findMany({
        where: {
          batchId: pItem.batchId,
          invoice: { status: { not: 'CANCELLED' } }
        },
        include: { invoice: true }
      });

      const factor = batch.conversionFactor ?? batch.item?.conversionFactor ?? 1;
      const availableStrips = Math.floor(batch.currentStock / factor);
      const inwardStrips = Math.floor(totalInwardUnits / factor);
      const medName = batch.item?.name || 'Medicine';

      let reason = `Batch "${batch.batchNumber}" of "${medName}" currently has only ${batch.currentStock} units (${availableStrips} strips) in stock, but this bill inwarded ${totalInwardUnits} units (${inwardStrips} strips).`;

      if (activeReturns.length > 0) {
        const cnNums = [...new Set(activeReturns.map(r => r.purchaseReturn.returnNumber))].join(', ');
        reason += ` There are active Credit Note(s) (${cnNums}) referencing this batch. Please delete or reverse those Credit Note(s) first before cancelling this purchase bill.`;
      } else if (activeInvoices.length > 0) {
        const invNums = [...new Set(activeInvoices.map(i => i.invoice.invoiceNumber))].join(', ');
        reason += ` There are active Sales Invoice(s) (${invNums}) referencing this batch. Please cancel or adjust those Invoice(s) first before cancelling this purchase bill.`;
      } else {
        reason += ` Stock has already been consumed or adjusted below the inward quantity.`;
      }

      const err: any = new Error(reason);
      err.statusCode = 400;
      throw err;
    }
  }

  await prisma.$transaction(async (tx) => {
    // 1. Mark the purchase as CANCELLED (never delete historical purchase or purchase_items)
    await tx.purchase.update({
      where: { id: purchase.id },
      data: {
        status: 'CANCELLED',
        notes: purchase.notes ? `${purchase.notes} | [CANCELLED on ${new Date().toISOString()}]` : `[CANCELLED on ${new Date().toISOString()}]`
      }
    });

    // 2. Reverse inward stock using exact decrement and append-only audit entries
    for (const pItem of purchase.items) {
      const totalInwardUnits = pItem.quantity + (pItem.freeQuantity || 0);

      // Deduct inward stock from batch
      const batch = await tx.batch.findUnique({ where: { id: pItem.batchId } });
      if (batch) {
        await tx.batch.update({
          where: { id: pItem.batchId },
          data: { currentStock: { decrement: totalInwardUnits } }
        });
      }

      // Write append-only compensating reversal in stock_ledger (NEVER delete historical rows)
      await tx.stockLedger.create({
        data: {
          companyId,
          itemId: pItem.itemId,
          batchId: pItem.batchId,
          entryType: 'PURCHASE_RETURN',
          quantity: -totalInwardUnits, // Negative to reverse inward stock
          unitPrice: pItem.purchaseRate,
          referenceId: purchase.id,
          notes: `Reversal for Cancelled Purchase Bill #${purchase.invoiceNumber} (-${totalInwardUnits} units reversed)`,
          createdBy: userId
        }
      });
    }

    // 3. Adjust supplier outstanding balance if there was unpaid amount
    const totalAmount = Number(purchase.totalAmount);
    const paidAmount = Number(purchase.paidAmount);
    const unpaidAmount = Math.max(0, totalAmount - paidAmount);
    if (unpaidAmount > 0) {
      await tx.party.update({
        where: { id: purchase.supplierId },
        data: {
          outstandingBalance: { decrement: unpaidAmount }
        }
      });
    }

    // 4. Void any payment vouchers associated with this cancelled bill
    if (paidAmount > 0) {
      await tx.payment.deleteMany({
        where: { companyId, purchaseId: purchase.id }
      });
    }
  });
}

/**
 * DELETE /purchases/:id (and POST /purchases/:id/cancel)
 * Cancels a purchase bill — marks status CANCELLED, writes append-only reversing stock ledger entries,
 * reverses batch stock, and adjusts supplier balance without deleting historical records.
 */
router.delete('/:id', async (req: CompanyScopedRequest, res: Response) => {
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const { id } = req.params;

  try {
    const purchase = await prisma.purchase.findFirst({
      where: { id, companyId },
      include: {
        items: {
          include: {
            batch: true
          }
        }
      }
    });

    if (!purchase) {
      res.status(404).json({ error: 'Purchase bill not found' });
      return;
    }

    if (purchase.status === 'CANCELLED') {
      // Permanently delete cancelled purchase bill and its item records
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL app.allow_ledger_cleanup = 'on';");
        await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
        await tx.stockLedger.deleteMany({ where: { referenceId: id } });
        await tx.purchase.delete({ where: { id } });
      });
      res.status(200).json({ message: `Cancelled purchase bill "${purchase.invoiceNumber}" permanently deleted` });
      return;
    }

    await cancelPurchaseBill(purchase, companyId, userId);

    res.status(200).json({
      message: `Purchase bill "${purchase.invoiceNumber}" cancelled and stock reversed via append-only reversing ledger entries`,
      status: 'CANCELLED'
    });
  } catch (error: any) {
    failure('Error cancelling purchase:', error);
    res.status(error.statusCode || 500).json({ error: (error.statusCode < 500 && error.message) || 'Failed to cancel purchase' });
  }
});

router.post('/:id/cancel', async (req: CompanyScopedRequest, res: Response) => {
  // Alias for cancellation
  const companyId = req.company!.id;
  const userId = req.user!.userId;
  const { id } = req.params;

  try {
    const purchase = await prisma.purchase.findFirst({
      where: { id, companyId },
      include: {
        items: {
          include: {
            batch: true
          }
        }
      }
    });

    if (!purchase) {
      res.status(404).json({ error: 'Purchase bill not found' });
      return;
    }

    if (purchase.status === 'CANCELLED') {
      res.status(400).json({ error: `Purchase bill "${purchase.invoiceNumber}" is already cancelled` });
      return;
    }

    await cancelPurchaseBill(purchase, companyId, userId);

    res.status(200).json({
      message: `Purchase bill "${purchase.invoiceNumber}" cancelled and stock reversed via append-only reversing ledger entries`,
      status: 'CANCELLED'
    });
  } catch (error: any) {
    failure('Error cancelling purchase:', error);
    res.status(error.statusCode || 500).json({ error: (error.statusCode < 500 && error.message) || 'Failed to cancel purchase' });
  }
});

export default router;
