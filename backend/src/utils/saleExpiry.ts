// Expiry is stored as a date. A batch is usable through that day in India.
// An edit may retain or reduce units already sold, including across split lines.
export function saleExpiryGuard(previous: {batchId: string; quantity:number; freeQuantity:number}[] = [], now = new Date()) {
  const today = new Date(now.getTime() + 330 * 60000).toISOString().slice(0,10);
  const remaining = new Map<string, number>();
  for (const line of previous) {
    remaining.set(line.batchId, (remaining.get(line.batchId) ?? 0) + line.quantity + line.freeQuantity);
  }
  return (batch: {id:string; expiryDate: Date}, units: number) => {
    if (batch.expiryDate.toISOString().slice(0,10) >= today) return true;
    const available = remaining.get(batch.id) ?? 0;
    if (units > available) return false;
    remaining.set(batch.id, available - units);
    return true;
  };
}
