import type { Prisma } from '@prisma/client';

export class SaleBatchConflict extends Error {}

export async function deductSaleStock(
  tx: Pick<Prisma.TransactionClient, 'batch'>,
  companyId: string,
  invoiceDate: Date,
  line: { batchId: string; itemId: string; batchNumber: string },
  units: number
) {
  // Keep negative-stock checkout, but recheck eligibility at the write.
  const { count } = await tx.batch.updateMany({
    where: {
      companyId, id: line.batchId, itemId: line.itemId,
      expiryDate: { gt: invoiceDate }
    },
    data: { currentStock: { decrement: units } }
  });
  if (count !== 1) {
    throw new SaleBatchConflict(`Batch ${line.batchNumber} is unavailable or expired on the invoice date.`);
  }
}
