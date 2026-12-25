import { failure } from '../utils/logger.js';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import type { CompanyScopedRequest } from '../middleware/company.js';
import prisma from '../prisma.js';
import { parseFilterStartDate, parseFilterEndDate } from '../utils/dateUtils.js';
import { formatReturns, returnRows } from '../utils/patientReturns.js';

interface Period {
  invoiceCount: number;
  activeCount: number;
  b2bCount: number;
  grossSalesVal: number;
  totalReceivedVal: number;
  grossCost: number;
  grossProfit: number;
  cashReceivedVal: number;
  upiReceivedVal: number;
  cardReceivedVal: number;
  cashCount: number;
  upiCount: number;
  cardCount: number;
}

export async function salesReport(req: CompanyScopedRequest, res: Response) {
  const company = req.company!.id;
  const param = (name: string) => (typeof req.query[name] === 'string' ? String(req.query[name]).trim() : '');
  const start = parseFilterStartDate(param('startDate'));
  const end = parseFilterEndDate(param('endDate'));
  if (
    (param('startDate') && !Number.isFinite(start?.getTime())) ||
    (param('endDate') && !Number.isFinite(end?.getTime())) ||
    (start && end && start > end)
  ) {
    res.status(400).json({ error: 'Invalid sales period' });
    return;
  }
  const page = Math.max(1, Math.min(10000000, parseInt(param('page')) || 1));
  const limit = Math.min(250, Math.max(1, parseInt(param('limit')) || 25));
  const skip = (page - 1) * limit;
  const search = param('search').toLowerCase();
  const type = param('type');
  try {
    // Round cost and MRP once per invoice, then sum. Never multiply header
    // amounts by the number of sale lines or include cancelled bills in money totals.
    const bills = prisma.$queryRaw<{ summary: Period; invoices: unknown[]; invoiceMatches: number }[]>`
      WITH period AS (
        SELECT i.*, p.gstin AS party_gstin,
          greatest(length(trim(i.customer_gstin)), length(trim(p.gstin)), 0) >= 10 AS b2b,
          i.status <> 'CANCELLED' AS active
        FROM invoices i LEFT JOIN parties p ON p.id=i.party_id AND p.company_id=i.company_id
        WHERE i.company_id=${company}
          ${start ? Prisma.sql`AND i.invoice_date >= ${start.toISOString()}::timestamp` : Prisma.empty}
          ${end ? Prisma.sql`AND i.invoice_date <= ${end.toISOString()}::timestamp` : Prisma.empty}
      ), lines AS (
        SELECT l.invoice_id, b.ptr, l.mrp,
          CASE WHEN l.strips > 0 OR l.loose_qty > 0 THEN l.strips ELSE 0 END AS packs,
          CASE WHEN l.strips > 0 OR l.loose_qty > 0 THEN l.loose_qty ELSE l.quantity END AS units,
          greatest(coalesce(b.conversion_factor, m.conversion_factor),1) AS factor
        FROM invoice_items l JOIN period i ON i.id=l.invoice_id
        JOIN batches b ON b.id=l.batch_id AND b.company_id=i.company_id
        JOIN items m ON m.id=l.item_id AND m.company_id=i.company_id
      ), costs AS (
        SELECT invoice_id, count(*) AS n,
          round(sum(packs*ptr + units*ptr/factor),2) AS cost,
          round(sum(packs*mrp + units*mrp/factor),2) AS retail
        FROM lines GROUP BY invoice_id
      ), bills AS (
        SELECT i.*, coalesce(c.n,0) AS n, coalesce(c.cost,0) AS cost,
          coalesce(c.retail,0) AS retail, greatest(c.retail-c.cost,0) AS profit
        FROM period i LEFT JOIN costs c ON c.invoice_id=i.id
      ), matches AS (
        SELECT * FROM bills WHERE
          ${type === 'B2B' ? Prisma.sql`b2b` : type === 'B2C' ? Prisma.sql`NOT b2b` : Prisma.sql`TRUE`}
          ${
            search
              ? Prisma.sql`AND strpos(lower(concat_ws(chr(31),invoice_number, customer_name, patient_name,
            customer_phone, customer_gstin, party_gstin, doctor_name, payment_mode)), ${search}) > 0`
              : Prisma.empty
          }
      ), visible AS (
        SELECT * FROM matches ORDER BY invoice_date DESC, created_at DESC, id DESC LIMIT ${limit} OFFSET ${skip}
      )
      SELECT json_build_object(
        'invoiceCount',count(*), 'activeCount',count(*) FILTER (WHERE active), 'b2bCount',count(*) FILTER (WHERE b2b),
        'grossSalesVal',coalesce(sum(grand_total) FILTER (WHERE active),0),
        'totalReceivedVal',coalesce(sum(paid_amount) FILTER (WHERE active),0),
        'grossCost',coalesce(sum(cost) FILTER (WHERE active),0),
        'grossProfit',coalesce(sum(profit) FILTER (WHERE active),0),
        'cashReceivedVal',coalesce(sum(paid_amount) FILTER (WHERE active AND upper(payment_mode)='CASH'),0),
        'upiReceivedVal',coalesce(sum(paid_amount) FILTER (WHERE active AND upper(payment_mode)='UPI'),0),
        'cardReceivedVal',coalesce(sum(paid_amount) FILTER (WHERE active AND upper(payment_mode)='CARD'),0),
        'cashCount',count(*) FILTER (WHERE active AND upper(payment_mode)='CASH'),
        'upiCount',count(*) FILTER (WHERE active AND upper(payment_mode)='UPI'),
        'cardCount',count(*) FILTER (WHERE active AND upper(payment_mode)='CARD')
      ) AS summary, (SELECT count(*)::int FROM matches) AS "invoiceMatches",
      coalesce((SELECT json_agg(json_build_object(
        'id',v.id,'invoiceNumber',v.invoice_number,'invoiceDate',v.invoice_date AT TIME ZONE 'UTC',
        'dueDate',v.due_date AT TIME ZONE 'UTC','createdAt',v.created_at AT TIME ZONE 'UTC',
        'customerName',v.customer_name,'customerPhone',v.customer_phone,
        'customerGstin',coalesce(nullif(v.customer_gstin,''),v.party_gstin),
        'doctorName',v.doctor_name,'patientName',v.patient_name,'paymentMode',v.payment_mode,
        'taxableAmount',v.taxable_amount,'totalTax',v.total_tax,'grandTotal',v.grand_total,
        'paidAmount',v.paid_amount,'balanceAmount',greatest(v.grand_total-v.paid_amount,0),
        'status',v.status,'notes',v.notes,'createdByUser',u.username,'itemsCount',v.n,
        'costAmount',v.cost,'mrpTotal',v.retail,'profitAmount',v.profit,
        'party',CASE WHEN p.id IS NOT NULL THEN json_build_object('id',p.id,'name',p.name,
          'mailTo',p.mail_to,'phone',p.phone,'gstin',p.gstin) END
      ) ORDER BY v.invoice_date DESC,v.created_at DESC,v.id DESC)
      FROM visible v JOIN users u ON u.id=v.created_by
      LEFT JOIN parties p ON p.id=v.party_id AND p.company_id=v.company_id), '[]'::json) AS invoices
      FROM bills
    `;
    const [[report], ledgers] = await prisma.$transaction(
      [bills, returnRows(company, param('startDate'), param('endDate'))],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    // Legacy text and structured notes use the same decoder as the returns API.
    // Page whole vouchers, never split an itemized refund between pages.
    const { formattedReturns, totalRefundAmount } = formatReturns(ledgers);
    const groups = new Map<string, typeof formattedReturns>();
    let returnedCost = new Prisma.Decimal(0);
    for (const line of formattedReturns) {
      const items = groups.get(line.voucherNumber) ?? [];
      items.push(line);
      groups.set(line.voucherNumber, items);
      const factor = line.conversionFactor || 1;
      const units = line.strips || line.looseQty ? line.strips * factor + line.looseQty : line.unitsReturned;
      returnedCost = returnedCost.plus(new Prisma.Decimal(line.ptr).times(units).div(factor));
    }
    const matches = [...groups.values()].filter(
      (items) =>
        !search ||
        items.some((line) =>
          [
            line.voucherNumber,
            line.patientName,
            line.reason,
            line.medicineName,
            line.batchNumber,
            line.sku,
          ].some((value) => value.toLowerCase().includes(search)),
        ),
    );
    const summary = report.summary;
    const net = (a: number, b: number | Prisma.Decimal) =>
      Math.max(0, new Prisma.Decimal(a).minus(b).toDecimalPlaces(2).toNumber());
    const refundProfit = Prisma.Decimal.max(0, new Prisma.Decimal(totalRefundAmount).minus(returnedCost));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      ...report,
      returns: matches.slice(skip, skip + limit).flat(),
      returnMatches: matches.length,
      summary: {
        ...summary,
        voucherCount: groups.size,
        returnCount: formattedReturns.length,
        totalReturnsVal: totalRefundAmount,
        netSalesVal: net(summary.grossSalesVal, totalRefundAmount),
        netCostVal: net(summary.grossCost, returnedCost),
        netProfitVal: net(summary.grossProfit, refundProfit),
      },
    });
  } catch (error) {
    failure('Sales report failed:', error);
    res.status(500).json({ error: 'Unable to load the full sales report. Please retry.' });
  }
}
