import { failure } from '../utils/logger.js';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import type { CompanyScopedRequest } from '../middleware/company.js';
import prisma from '../prisma.js';
import { parseFilterStartDate, parseFilterEndDate } from '../utils/dateUtils.js';

export async function purchaseReport(req: CompanyScopedRequest, res: Response) {
  const companyId = req.company!.id;
  const param = (key: string) => (typeof req.query[key] === 'string' ? String(req.query[key]).trim() : '');
  const start = parseFilterStartDate(param('startDate'));
  const end = parseFilterEndDate(param('endDate'));
  if (
    (param('startDate') && !Number.isFinite(start?.getTime())) ||
    (param('endDate') && !Number.isFinite(end?.getTime())) ||
    (start && end && start > end)
  ) {
    res.status(400).json({ error: 'Invalid purchase period' });
    return;
  }
  const dates = { gte: start, lte: end };
  const status = param('status');
  const payments = param('tab') === 'PAYMENTS';
  const take = Math.min(250, Math.max(1, parseInt(param('limit')) || 25));
  const skip = (Math.min(10000000, Math.max(1, parseInt(param('page')) || 1)) - 1) * take;
  const billScope: Prisma.PurchaseWhereInput = {
    companyId,
    purchaseDate: dates,
    status: ['PAID', 'PARTIAL', 'UNPAID'].includes(status) ? status : undefined,
  };
  const paymentScope: Prisma.PaymentWhereInput = {
    companyId,
    paymentDate: dates,
    paymentType: 'PAYMENT_OUT',
  };
  const search = param('search');
  const match = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
  const bills: Prisma.PurchaseWhereInput = {
    ...billScope,
    OR: search
      ? [{ invoiceNumber: match }, { supplier: { name: match } }, { supplier: { mailTo: match } }]
      : undefined,
  };
  const vouchers: Prisma.PaymentWhereInput = {
    ...paymentScope,
    OR: search
      ? [
          { voucherNo: match },
          { referenceNo: match },
          { party: { name: match } },
          { party: { mailTo: match } },
          { purchase: { invoiceNumber: match } },
        ]
      : undefined,
  };
  try {
    // One snapshot. Text search narrows the list only. Payment dates are independent of bill dates.
    const paymentTotals = prisma.payment.groupBy({
      by: ['paymentMode'],
      where: paymentScope,
      _count: true,
      _sum: { amount: true },
    });
    const purchaseTotals = prisma.purchase.groupBy({
      by: ['status'],
      where: billScope,
      _count: true,
      _sum: { totalAmount: true, paidAmount: true },
    });
    const [byStatus, byMode, total, rows, paid] = await prisma.$transaction(
      [
        purchaseTotals,
        paymentTotals,
        payments ? prisma.payment.count({ where: vouchers }) : prisma.purchase.count({ where: bills }),
        prisma.purchase.findMany({
          where: bills,
          skip,
          take: payments ? 0 : take,
          orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          include: {
            supplier: {
              select: { id: true, name: true, mailTo: true, phone: true, gstin: true, drugLicenseNo: true },
            },
            creator: { select: { username: true } },
            _count: { select: { items: true } },
          },
        }),
        prisma.payment.findMany({
          where: vouchers,
          skip,
          take: payments ? take : 0,
          orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          include: {
            party: { select: { name: true, mailTo: true } },
            purchase: { select: { invoiceNumber: true } },
          },
        }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const active = byStatus.filter((row) => row.status !== 'CANCELLED');
    const inward = active.reduce((s, r) => s.plus(r._sum.totalAmount ?? 0), new Prisma.Decimal(0));
    const outstanding = active.reduce((s, r) => s.minus(r._sum.paidAmount ?? 0), inward);
    const paidTotal = byMode.reduce((s, r) => s.plus(r._sum.amount ?? 0), new Prisma.Decimal(0));
    const cash = byMode
      .filter((r) => r.paymentMode.toUpperCase() === 'CASH')
      .reduce((s, r) => s.plus(r._sum.amount ?? 0), new Prisma.Decimal(0));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      total,
      summary: {
        count: byMode.reduce((s, r) => s + r._count, 0),
        totalPaidAmount: paidTotal.toNumber(),
        cashPaid: cash.toNumber(),
        digitalPaid: paidTotal.minus(cash).toNumber(),
        billCount: byStatus.reduce((s, r) => s + r._count, 0),
        activeCount: active.reduce((s, r) => s + r._count, 0),
        inward: inward.toNumber(),
        outstanding: outstanding.toNumber(),
      },
      purchases: rows.map((p) => ({
        id: p.id,
        invoiceNumber: p.invoiceNumber,
        purchaseDate: p.purchaseDate,
        dueDate: p.dueDate,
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
        itemsCount: p._count.items,
        createdAt: p.createdAt,
      })),
      paymentsMade: paid.map((p) => ({
        id: p.id,
        voucherNo: p.voucherNo,
        amount: Number(p.amount),
        paymentDate: p.paymentDate,
        paymentMode: p.paymentMode,
        referenceNo: p.referenceNo,
        notes: p.notes,
        supplierName: p.party.mailTo || p.party.name || 'Supplier',
        purchaseId: p.purchaseId,
        purchaseInvoiceNumber: p.purchase?.invoiceNumber || null,
      })),
    });
  } catch (error) {
    failure('Purchase report failed:', error);
    res.status(500).json({ error: 'Failed to load purchase report' });
  }
}
