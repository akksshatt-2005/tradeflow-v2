import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { InvoiceListItem, PatientReturnItem } from './Sales';

export const BILLS_PER_PAGE = 25;
interface Summary {
  invoiceCount: number;
  activeCount: number;
  b2bCount: number;
  voucherCount: number;
  returnCount: number;
  grossSalesVal: number;
  totalReturnsVal: number;
  netSalesVal: number;
  totalReceivedVal: number;
  cashReceivedVal: number;
  upiReceivedVal: number;
  cardReceivedVal: number;
  cashCount: number;
  upiCount: number;
  cardCount: number;
  netCostVal: number;
  netProfitVal: number;
}
interface SalesReport {
  summary: Summary;
  invoices: InvoiceListItem[];
  returns: PatientReturnItem[];
  invoiceMatches: number;
  returnMatches: number;
}
interface Period {
  startDate: string;
  endDate: string;
}
interface View extends Period {
  companyId?: string;
  search: string;
  type: string;
  tab: 'INVOICES' | 'RETURNS';
  valid: boolean;
}
function read(companyId: string, params: URLSearchParams, signal?: AbortSignal) {
  return api.get<SalesReport>('/api/invoices/report?' + params, { companyId, signal });
}

export function useSalesReport({ companyId, startDate, endDate, search, type, tab, valid }: View) {
  const filter = JSON.stringify([companyId, startDate, endDate, search, type, tab]);
  const [cursor, setCursor] = useState({ filter, page: 1 });
  // Returning to a previous filter must start on its first page too.
  if (filter !== cursor.filter) setCursor({ filter, page: 1 });
  const page = filter === cursor.filter ? cursor.page : 1;
  const setPage = (value: number) => setCursor({ filter, page: value });
  const key = JSON.stringify([filter, page]);
  const [revision, setRevision] = useState(0);
  const cache = useRef(new Map<string, { time: number; report: SalesReport }>());
  const [result, setResult] = useState<{
    key: string;
    revision: number;
    report?: SalesReport;
    error?: string;
  }>();
  const lastSearch = useRef('');
  const refresh = () => {
    cache.current.clear();
    setRevision((n) => n + 1);
  };
  useEffect(() => {
    if (!valid || !companyId) return;
    const controller = new AbortController();
    const delay = search && search !== lastSearch.current ? 220 : 0;
    lastSearch.current = search;
    const timer = window.setTimeout(async () => {
      try {
        const report = await read(
          companyId,
          new URLSearchParams({
            startDate,
            endDate,
            search,
            type,
            page: String(page),
            limit: String(BILLS_PER_PAGE),
          }),
          AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        );
        if (controller.signal.aborted) return;
        const count = tab === 'INVOICES' ? report.invoiceMatches : report.returnMatches;
        const lastPage = Math.max(1, Math.ceil(count / BILLS_PER_PAGE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        if (!search && page === 1) {
          if (cache.current.size >= 8) cache.current.delete(cache.current.keys().next().value!);
          cache.current.set(key, { time: Date.now(), report });
        }
        setResult({ key, revision, report });
      } catch {
        if (controller.signal.aborted) return;
        cache.current.delete(key);
        setResult({ key, revision, error: 'Could not load the full sales report. Please retry.' });
      }
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, revision, valid, companyId, startDate, endDate, search, type, page, tab]);

  // Cached periods are only for display during revalidation. Exports always read fresh data.
  const current = result?.key === key && result.revision === revision ? result : undefined;
  const saved = cache.current.get(key);
  const report = valid
    ? (current?.report ?? (saved && Date.now() - saved.time < 30000 ? saved.report : undefined))
    : undefined;
  return {
    report,
    page,
    setPage,
    refresh,
    pending: valid && !current,
    failure: valid ? current?.error : 'Choose a valid start and end date.',
  };
}

export async function exportPeriod(companyId: string, { startDate, endDate }: Period) {
  const limit = 250;
  const invoices: InvoiceListItem[] = [];
  const returns: PatientReturnItem[] = [];
  let summary: Summary | undefined;
  for (let page = 1; ; page++) {
    const data = await read(
      companyId,
      new URLSearchParams({ startDate, endDate, page: String(page), limit: String(limit) }),
    );
    summary ??= data.summary;
    if (JSON.stringify(summary) !== JSON.stringify(data.summary))
      throw new Error('Sales changed during export. Please retry.');
    invoices.push(...data.invoices);
    returns.push(...data.returns);
    if (page * limit >= Math.max(summary.invoiceCount, summary.voucherCount)) break;
  }
  if (
    invoices.length !== summary.invoiceCount ||
    returns.length !== summary.returnCount ||
    new Set(invoices.map((row) => row.id)).size !== summary.invoiceCount ||
    new Set(returns.map((row) => row.id)).size !== summary.returnCount
  ) {
    throw new Error('Sales changed during export. Please retry.');
  }
  return { invoices, returns, summary };
}
