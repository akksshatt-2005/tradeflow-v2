import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { getLocalDateString } from '../utils/dateUtils';


import NewPurchase from './NewPurchase';
import PaginationBar from '../components/PaginationBar';
import {
  Truck,
  Plus,
  Search,
  FileText,
  Calendar,
  IndianRupee,
  CheckCircle2,
  Clock,
  AlertCircle,
  Eye,
  X,
  CreditCard,
  Building2,
  Trash2,
  Edit2,
  Download
} from 'lucide-react';

interface PurchaseItemDetail {
  id: string;
  medicineName: string;
  genericName?: string | null;
  sku: string;
  unit: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  freeQuantity: number;
  purchaseRate: number;
  mrp: number;
  discountPercent: number;
  taxableValue: number;
  gstRate: number;
  gstAmount: number;
  totalAmount: number;
}

interface PurchaseBill {
  id: string;
  invoiceNumber: string;
  purchaseDate: string;
  dueDate?: string | null;
  paymentMode: string;
  subtotal: number;
  totalDiscount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  totalAmount: number;
  paidAmount: number;
  status: 'PAID' | 'PARTIAL' | 'UNPAID' | 'CANCELLED';
  notes?: string | null;
  supplier: {
    id: string;
    name: string;
    mailTo?: string | null;
    phone?: string | null;
    gstin?: string | null;
    drugLicenseNo?: string | null;
    outstandingBalance: number;
  };
  createdByUser: string;
  itemsCount: number;
  payments?: Array<{
    id: string;
    voucherNo: string;
    amount: number;
    paymentDate: string;
    paymentMode: string;
    referenceNo?: string | null;
    notes?: string | null;
  }>;
  createdAt: string;
}

interface PurchasePaymentItem {
  id: string;
  voucherNo: string;
  amount: number;
  paymentDate: string;
  paymentMode: string;
  referenceNo?: string | null;
  notes?: string | null;
  supplierName: string;
  purchaseId?: string | null;
  purchaseInvoiceNumber?: string | null;
}

type PeriodOption = 'TODAY' | 'WEEK' | 'MONTH' | 'ALL' | 'CUSTOM';
type PurchaseTab = 'BILLS' | 'PAYMENTS';

interface PurchasesProps {
  initialShowNewPurchase?: boolean;
}

export default function Purchases({ initialShowNewPurchase = false }: PurchasesProps = {}) {
  const { activeCompany } = useAuth();
  type PackIssue = { id: string; purchaseId: string; number: string; medicine: string; batch: string;
    stock: number; pack: string | null; size: number; catalog: number };
  const [packIssues, setPackIssues] = useState<PackIssue[]>();
  const [scanning, setScanning] = useState(false);
  const scan = useRef<AbortController>();
  useEffect(() => {
    setPackIssues(undefined);
    setScanning(false);
    return () => scan.current?.abort();
  }, [activeCompany?.id]);
  const reviewPacks = async () => {
    if (!activeCompany || scanning) return;
    const controller = new AbortController();
    scan.current = controller;
    setScanning(true);
    setPackIssues(undefined);
    try {
      let cursor = '';
      const issues: PackIssue[] = [];
      do {
        const page: { issues: PackIssue[]; next: string | null } = await api.get(
          '/api/purchases/pack-report?after=' + encodeURIComponent(cursor),
          {companyId: activeCompany.id, signal: controller.signal});
        if (controller.signal.aborted) return;
        issues.push(...page.issues);
        cursor = page.next || '';
      } while (cursor);
      setPackIssues(issues);
    } catch {
      if (!controller.signal.aborted) window.alert('Could not complete pack review. Please retry.');
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  };
  const [mutating, setMutating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [period, setPeriod] = useState<PeriodOption>('TODAY');
  const [customStartDate, setCustomStartDate] = useState(getLocalDateString());
  const [customEndDate, setCustomEndDate] = useState(getLocalDateString());
  const [activeTab, setActiveTab] = useState<PurchaseTab>('BILLS');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PAID' | 'PARTIAL' | 'UNPAID'>('ALL');
  const [search, setSearch] = useState('');
  const BILLS_PER_PAGE = 25;
  const [error, setError] = useState<string | null>(null);

  // View / Creation State (Synced with sidebar vs dashboard routing)
  const [showNewPurchase, setShowNewPurchase] = useState(initialShowNewPurchase);

  useEffect(() => {
    if (initialShowNewPurchase !== undefined) {
      setShowNewPurchase(initialShowNewPurchase);
    }
  }, [initialShowNewPurchase]);

  const [editingPurchaseId, setEditingPurchaseId] = useState<string | null>(null);
  const [viewingPurchase, setViewingPurchase] = useState<any | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Payment Recording State
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(getLocalDateString());
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'BANK_TRANSFER' | 'UPI' | 'CHEQUE'>('CASH');
  const [referenceNo, setReferenceNo] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [recordingPayment, setRecordingPayment] = useState(false);

  // Global event triggers for New Purchase Entry
  useEffect(() => {
    const onOpen = () => setShowNewPurchase(true);
    const onClose = () => setShowNewPurchase(false);
    window.addEventListener('tradeflow_open_new_purchase', onOpen);
    window.addEventListener('tradeflow_close_new_purchase', onClose);
    return () => {
      window.removeEventListener('tradeflow_open_new_purchase', onOpen);
      window.removeEventListener('tradeflow_close_new_purchase', onClose);
    };
  }, []);

  const getDateRangeForPeriod = (p: PeriodOption, customStart?: string, customEnd?: string) => {
    const now = new Date();
    const todayStr = getLocalDateString(now);

    if (p === 'TODAY') {
      return { startDate: todayStr, endDate: todayStr, label: "Today's Purchase (1 Day)" };
    }
    if (p === 'WEEK') {
      const past7 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      return { startDate: getLocalDateString(past7), endDate: todayStr, label: '1 Week (Last 7 Days)' };
    }
    if (p === 'MONTH') {
      const past30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      return { startDate: getLocalDateString(past30), endDate: todayStr, label: '1 Month (Last 30 Days)' };
    }
    if (p === 'CUSTOM') {
      return {
        startDate: customStart || '',
        endDate: customEnd || '',
        label: customStart && customEnd ? `Custom (${customStart} to ${customEnd})` : 'Custom Date Range'
      };
    }
    return { startDate: '', endDate: '', label: 'All Records' };
  };

  // Keyboard Shortcut: Escape to close viewingPurchase or payment modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showPaymentModal) {
          setShowPaymentModal(false);
        } else if (viewingPurchase) {
          setViewingPurchase(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPaymentModal, viewingPurchase]);

  interface Report {
    purchases: PurchaseBill[];
    paymentsMade: PurchasePaymentItem[];
    total: number;
    summary: {count:number; totalPaidAmount:number; cashPaid:number; digitalPaid:number;
      billCount:number; activeCount:number; inward:number; outstanding:number};
  }
  const {startDate,endDate} = getDateRangeForPeriod(period, customStartDate, customEndDate);
  const valid = period !== 'CUSTOM' || !!(startDate && endDate && startDate <= endDate);
  const filters = new URLSearchParams({startDate,endDate,status:statusFilter,tab:activeTab,search}).toString();
  const scope = activeCompany?.id + '?' + filters;
  const [cursor,setCursor] = useState({scope,page:1});
  if (cursor.scope !== scope) setCursor({scope,page:1});
  const currentPage = cursor.scope === scope ? cursor.page : 1;
  const setCurrentPage = (page:number) => setCursor({scope,page});
  const [revision,refresh] = useState(0);
  const cache = useRef(new Map<string,{time:number;data:Report}>());
  const key = JSON.stringify([scope,currentPage,revision]);
  const [result,setResult] = useState<{key:string;data?:Report}>();
  const fetchPurchases = () => {
    cache.current.clear();
    refresh(n=>n+1);
  };
  const lastSearch = useRef('');
  useEffect(()=>{
    if(!activeCompany || !valid) return;
    const controller = new AbortController();
    const wait = search && lastSearch.current !== search ? 220 : 0;
    lastSearch.current = search;
    const timer = window.setTimeout(async()=>{
      try {
        const data = await api.get<Report>(`/api/purchases/report?${filters}&page=${currentPage}&limit=${BILLS_PER_PAGE}`,{
          companyId:activeCompany.id,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])
        });
        if(controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(data.total/BILLS_PER_PAGE));
        if(currentPage>last){ setCurrentPage(last); return; }
        if(!search && currentPage===1){
          if(cache.current.size>=8) cache.current.delete(cache.current.keys().next().value!);
          cache.current.set(key,{time:Date.now(),data});
        }
        setResult({key,data});
      } catch {
        if(controller.signal.aborted) return;
        cache.current.delete(key);
        setResult({key});
      }
    },wait);
    return ()=>{window.clearTimeout(timer); controller.abort();};
  },[key,filters,valid,activeCompany?.id,search,currentPage]);
  const cached = cache.current.get(key);
  const pending = valid && result?.key !== key;
  const report = !valid ? undefined : pending
    ? (cached && Date.now()-cached.time<30000 ? cached.data : undefined) : result?.data;
  const failed = !pending && !report;
  const loading = mutating || !report;
  const purchases = report?.purchases ?? [];
  const paymentsMade = report?.paymentsMade ?? [];
  const paymentsSummary = report?.summary;
  const totalInwardValue = paymentsSummary?.inward ?? 0;
  const totalUnpaidValue = paymentsSummary?.outstanding ?? 0;

  const handleExportPurchases = async () => {
    if (!activeCompany || exporting) return;
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const purchases: PurchaseBill[] = [];
      let expected: string | undefined;
      for(let page=1; ;page++){
        // Preserve full period/status export regardless of the visible page or text search.
        const params = new URLSearchParams({startDate,endDate,status:statusFilter,page:String(page),limit:'250'});
        const data = await api.get<Report>('/api/purchases/report?'+params,{companyId:activeCompany.id});
        expected ??= JSON.stringify(data.summary);
        if(expected !== JSON.stringify(data.summary)) throw new Error('Purchases changed. Retry export.');
        purchases.push(...data.purchases);
        if(page*250>=data.total){
          if(purchases.length!==data.total || new Set(purchases.map(p=>p.id)).size!==data.total)
            throw new Error('Purchases changed. Retry export.');
          break;
        }
      }
      if (purchases.length === 0) {
        alert('No purchase bills to export.');
        return;
      }
      const data = purchases.map((p, idx) => ({
        'S.No': idx + 1,
        'Bill / Invoice #': p.invoiceNumber,
        'Bill Date': p.purchaseDate ? getLocalDateString(new Date(p.purchaseDate)) : '',
        'Due Date': p.dueDate ? getLocalDateString(new Date(p.dueDate)) : '',
        'Supplier / Firm Name': p.supplier.mailTo || p.supplier.name,
        'Supplier GSTIN': p.supplier.gstin || '',
        'Supplier DL No': p.supplier.drugLicenseNo || '',
        'Payment Mode': p.paymentMode,
        'Items Count': p.itemsCount,
        'Subtotal (₹)': p.subtotal,
        'Total Discount (₹)': p.totalDiscount,
        'Taxable Amount (₹)': p.taxableAmount,
        'CGST (₹)': p.cgstAmount,
        'SGST (₹)': p.sgstAmount,
        'IGST (₹)': p.igstAmount,
        'Round Off (₹)': p.roundOff,
        'Total Amount (₹)': p.totalAmount,
        'Paid Amount (₹)': p.paidAmount,
        'Balance Due (₹)': p.totalAmount - p.paidAmount,
        'Bill Status': p.status,
        'Created By': p.createdByUser,
        'Notes': p.notes || ''
      }));

      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Purchase Bills');
      const compName = (activeCompany?.name || 'Purchases').replace(/[^a-zA-Z0-9_-]/g, '_');
      XLSX.writeFile(workbook, `Purchases_${compName}_${getLocalDateString()}.xlsx`);
    } catch(err:any) {
      setError(err.message || 'Export failed');
    } finally {setExporting(false);}

  };

  const handleOpenDetails = async (id: string) => {
    if (!activeCompany) return;
    try {
      setLoadingDetails(true);
      const res = await api.get<{ purchase: any }>(`/api/purchases/${id}`, {
        companyId: activeCompany.id
      });
      setViewingPurchase(res.purchase);
    } catch (err: any) {
      setError(err.message || 'Failed to load purchase details');
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !viewingPurchase) return;

    try {
      setRecordingPayment(true);
      setError(null);

      await api.post(`/api/purchases/${viewingPurchase.id}/payment`, {
        paymentAmount: parseFloat(paymentAmount),
        paymentDate,
        paymentMode,
        referenceNo: referenceNo.trim() || undefined,
        notes: paymentNotes.trim() || undefined
      }, {
        companyId: activeCompany.id
      });

      setShowPaymentModal(false);
      setPaymentAmount('');
      setPaymentDate(getLocalDateString());
      setReferenceNo('');
      setPaymentNotes('');
      await handleOpenDetails(viewingPurchase.id);
      fetchPurchases();
    } catch (err: any) {
      setError(err.message || 'Failed to record payment');
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleVoidPayment = async (paymentId: string, voucherNo: string, amount: number) => {
    if (!activeCompany || !viewingPurchase) return;
    const confirm = window.confirm(
      `Are you sure you want to void payment voucher #${voucherNo} of ₹${amount.toFixed(2)}?\n\nThis will atomically:\n- Restore ₹${amount.toFixed(2)} to supplier outstanding balance\n- Update purchase bill balance due\n- Remove this payment entry from supplier ledger`
    );
    if (!confirm) return;

    try {
      setRecordingPayment(true);
      setError(null);
      await api.delete(`/api/purchases/payments/${paymentId}`, {
        companyId: activeCompany.id
      });
      await handleOpenDetails(viewingPurchase.id);
      fetchPurchases();
    } catch (err: any) {
      console.error('Failed to void payment:', err);
      const msg = err.message || 'Failed to void payment voucher';
      setError(msg);
      window.alert(msg);
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleDeletePurchase = async (id: string, invoiceNumber: string) => {
    if (!activeCompany) return;
    const target = purchases.find(p => p.id === id);
    const isCancelled = target?.status === 'CANCELLED';

    const confirmDelete = window.confirm(
      isCancelled
        ? `Permanently delete cancelled purchase bill #${invoiceNumber}?`
        : `Are you sure you want to cancel purchase bill #${invoiceNumber}?\n\nThis will atomically:\n- Mark the purchase bill as CANCELLED (preserving the audit trail)\n- Deduct inward stock from batch inventory\n- Write append-only reversing ledger entries (PURCHASE_RETURN)\n- Revert supplier outstanding balance if unpaid`
    );
    if (!confirmDelete) return;

    try {
      setMutating(true);
      setError(null);
      await api.delete(`/api/purchases/${id}`, {
        companyId: activeCompany.id
      });
      if (viewingPurchase?.id === id) {
        setViewingPurchase(null);
      }
      fetchPurchases();
    } catch (err: any) {
      console.error('Failed to cancel purchase:', err);
      const msg = err.message || 'Failed to cancel purchase bill';
      setError(msg);
      window.alert(msg);
    } finally {
      setMutating(false);
    }
  };

  if (showNewPurchase) {
    return (
      <NewPurchase
        editingPurchaseId={editingPurchaseId}
        onBack={() => {
          setShowNewPurchase(false);
          setEditingPurchaseId(null);
        }}
        onCreated={() => {
          setShowNewPurchase(false);
          setEditingPurchaseId(null);
          fetchPurchases();
        }}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
            Purchase Bills & Inward Stock Invoices
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Record distributor inward bills, stock receipts, batch lot creation, and accounts payable.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {activeCompany?.role.toLowerCase() === 'owner' &&
            <button className="btn btn-secondary" disabled={scanning} onClick={reviewPacks}>
              {scanning ? 'Checking packs…' : 'Review pack sizes'}
            </button>}
          <button
            onClick={handleExportPurchases} disabled={loading || exporting || pending}
            className="btn btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#f8fafc',
              color: '#334155',
              borderColor: '#cbd5e1',
              fontWeight: '600'
            }}
            title="Export all purchase bills to Excel (.xlsx)"
          >
            <Download size={15} />
            Export Excel
          </button>
          <button
            onClick={() => setShowNewPurchase(true)}
            className="btn btn-primary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <Plus size={16} />
            New Purchase Inward
          </button>
        </div>
      </div>
      {packIssues && activeCompany?.role.toLowerCase() === 'owner' &&
        <section className="card" style={{padding:16, maxHeight:350, overflow:'auto'}}>
          <button className="btn btn-secondary" style={{float:'right'}} onClick={() => setPackIssues(undefined)}>Close</button>
          <strong>Pack review · {packIssues.length} purchase lines</strong>
          <p>Check pack differences and negative stock against the original bills. Different batches may legitimately use different packs.</p>
          {packIssues.map(issue => <div key={issue.id} style={{padding:'8px 0', borderTop:'1px solid var(--border-color)'}}>
            <button className="btn btn-secondary" onClick={() => {
              setPackIssues(undefined);
              setEditingPurchaseId(issue.purchaseId);
              setShowNewPurchase(true);
            }}>Open #{issue.number}</button>
            {' '}{issue.medicine} · {issue.batch} · Bill {issue.pack || 'unknown'} · Batch 1×{issue.size} · Catalog 1×{issue.catalog} · Stock {issue.stock}
          </div>)}
        </section>}

      {failed && <div role="alert">{valid ? <>Could not load purchases. <button className="btn btn-secondary" onClick={fetchPurchases}>Retry</button></> : 'Choose a valid date range.'}</div>}
      {pending && <div role="status">{report ? 'Refreshing saved figures…' : 'Loading purchases…'}</div>}
      {paymentsSummary && <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
        <div className="card" style={{ padding: '14px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
            Inward Purchases ({period === 'TODAY' ? 'Today' : period === 'WEEK' ? '7 Days' : period === 'MONTH' ? '30 Days' : period === 'CUSTOM' ? 'Custom' : 'All'})
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
            ₹{totalInwardValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
            {paymentsSummary.activeCount} active bill{paymentsSummary.activeCount !== 1 ? 's' : ''}
          </div>
        </div>

        <div
          className="card"
          onClick={() => setActiveTab('PAYMENTS')}
          style={{ padding: '14px', cursor: 'pointer', borderColor: activeTab === 'PAYMENTS' ? 'var(--brand-teal, #0f766e)' : undefined }}
          title="Click to view payments made in this period"
        >
          <div style={{ fontSize: '11px', color: '#0f766e', fontWeight: 700, textTransform: 'uppercase' }}>
            Payments Made ({paymentsSummary.count})
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#0f766e', marginTop: '4px' }}>
            ₹{paymentsSummary.totalPaidAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
            Cash: ₹{paymentsSummary.cashPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} • Bank/UPI: ₹{paymentsSummary.digitalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>

        <div className="card" style={{ padding: '14px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
            Supplier Bills Count
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#0284c7', marginTop: '4px' }}>
            {paymentsSummary.billCount} bills
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
            In selected date range
          </div>
        </div>

        <div className="card" style={{ padding: '14px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
            Outstanding Payables
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: totalUnpaidValue > 0 ? '#ef4444' : '#16a34a', marginTop: '4px' }}>
            ₹{totalUnpaidValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
            Unpaid on shown bills
          </div>
        </div>
      </div>

      </>}
      {/* Period Filter Bar (Matches Sales Page) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ display: 'flex', gap: '4px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '4px', flexWrap: 'wrap' }}>
          {[
            { id: 'TODAY', label: '1 Day Purchase (Today)' },
            { id: 'WEEK', label: '1 Week' },
            { id: 'MONTH', label: '1 Month' },
            { id: 'ALL', label: 'All Records' },
            { id: 'CUSTOM', label: 'Customized Date' }
          ].map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id as PeriodOption)}
              className={`btn ${period === p.id ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '5px 11px' }}
            >
              {p.label}
            </button>
          ))}
        </div>

        {period === 'CUSTOM' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>From:</label>
            <input
              type="date"
              value={customStartDate}
              onChange={e => setCustomStartDate(e.target.value)}
              style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid var(--border)', fontSize: '12px' }}
            />
            <label style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>To:</label>
            <input
              type="date"
              value={customEndDate}
              onChange={e => setCustomEndDate(e.target.value)}
              style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid var(--border)', fontSize: '12px' }}
            />
          </div>
        )}
      </div>

      {/* Filter Tabs & Search */}
      <div style={{
        background: 'var(--surface)',
        padding: '12px 16px',
        borderRadius: '8px',
        border: '1px solid var(--border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: '4px', paddingRight: '10px', borderRight: '1px solid var(--border)' }}>
            <button
              type="button"
              onClick={() => setActiveTab('BILLS')}
              className={`btn ${activeTab === 'BILLS' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
            >
              Purchase Bills ({paymentsSummary?.billCount ?? '…'})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('PAYMENTS')}
              className={`btn ${activeTab === 'PAYMENTS' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
            >
              Payments Made ({paymentsSummary?.count ?? '…'})
            </button>
          </div>

          {activeTab === 'BILLS' && (['ALL', 'UNPAID', 'PARTIAL', 'PAID'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={`btn ${statusFilter === tab ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
            >
              {tab === 'ALL' ? statusFilter === 'ALL' && paymentsSummary ? `All (${paymentsSummary.billCount})` : 'All' : tab}
            </button>
          ))}
        </div>

        <div className="search-box" style={{ maxWidth: '340px', minWidth: '240px' }}>
          <Search size={15} />
          <input
            type="text"
            placeholder={activeTab === 'BILLS' ? 'Search bill number or supplier...' : 'Search voucher, bill # or supplier...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <div style={{
          background: '#fef2f2',
          border: '1px solid #fecaca',
          color: '#b91c1c',
          padding: '10px 14px',
          borderRadius: '6px',
          fontSize: '13px'
        }}>
          {error}
        </div>
      )}

      {/* Purchases Table */}
      {activeTab === 'BILLS' && (
      <div style={{
        background: 'var(--surface)',
        borderRadius: '8px',
        border: '1px solid var(--border)',
        overflowX: 'auto'
      }}>
        <table style={{ width: '100%', minWidth: '950px', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              <th style={{ padding: '12px 16px', fontWeight: 600 }}>BILL / INVOICE NO</th>
              <th style={{ padding: '12px 16px', fontWeight: 600 }}>WHOLESALER / SUPPLIER</th>
              <th style={{ padding: '12px 16px', fontWeight: 600 }}>PURCHASE DATE</th>
              <th style={{ padding: '12px 16px', fontWeight: 600 }}>PAYMENT MODE</th>
              <th style={{ padding: '12px 16px', fontWeight: 600 }}>STATUS</th>
              <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>BILL AMOUNT</th>
              <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: 'center', minWidth: '210px' }}>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {failed ? null : loading ? (
              <tr>
                <td colSpan={7} style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  Loading purchase bills...
                </td>
              </tr>
            ) : purchases.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  <Truck size={36} style={{ color: '#cbd5e1', marginBottom: '8px' }} />
                  <div>No purchase bills recorded.</div>
                  <button
                    onClick={() => setShowNewPurchase(true)}
                    className="btn btn-secondary"
                    style={{ marginTop: '12px', fontSize: '12px' }}
                  >
                    + Record First Purchase Inward
                  </button>
                </td>
              </tr>
            ) : (
              purchases
                .map(p => {
                const isPaid = p.status === 'PAID';
                const isPartial = p.status === 'PARTIAL';

                return (
                  <tr key={p.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '12px 16px', fontFamily: 'monospace', fontWeight: 700, color: 'var(--brand-primary)' }}>
                      {p.invoiceNumber}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{p.supplier.mailTo || p.supplier.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {p.supplier.mailTo && p.supplier.name && p.supplier.mailTo !== p.supplier.name && (
                          <span>Legal: {p.supplier.name} • </span>
                        )}
                        {p.supplier.gstin ? `GSTIN: ${p.supplier.gstin}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      {new Date(p.purchaseDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{
                        background: '#f1f5f9',
                        padding: '3px 6px',
                        borderRadius: '4px',
                        fontSize: '11px',
                        fontWeight: 600
                      }}>
                        {p.paymentMode}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '4px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: isPaid ? '#f0fdf4' : (isPartial ? '#fef3c7' : (p.status === 'CANCELLED' ? '#f1f5f9' : '#fef2f2')),
                        color: isPaid ? '#15803d' : (isPartial ? '#d97706' : (p.status === 'CANCELLED' ? '#64748b' : '#b91c1c'))
                      }}>
                        {p.status}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700 }}>
                      ₹{p.totalAmount.toFixed(2)}
                      {p.status !== 'PAID' && p.status !== 'CANCELLED' && (
                        <div style={{ fontSize: '11px', color: '#b91c1c', fontWeight: 500 }}>
                          Due: ₹{(p.totalAmount - p.paidAmount).toFixed(2)}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', alignItems: 'center' }}>
                        <button
                          onClick={() => handleOpenDetails(p.id)}
                          className="btn btn-secondary btn-sm"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', padding: '4px 8px' }}
                          title="View Bill details"
                        >
                          <Eye size={13} /> View
                        </button>
                        {p.status !== 'CANCELLED' && (
                          <button
                            onClick={() => {
                              setEditingPurchaseId(p.id);
                              setShowNewPurchase(true);
                            }}
                            className="btn btn-sm"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11.5px',
                              fontWeight: '600',
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #93c5fd',
                              padding: '4px 8px',
                              cursor: 'pointer',
                              borderRadius: '4px'
                            }}
                            title="Edit purchase bill"
                          >
                            <Edit2 size={13} /> Edit
                          </button>
                        )}
                        <button
                          onClick={() => handleDeletePurchase(p.id, p.invoiceNumber)}
                          className="btn btn-sm"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '11.5px',
                            fontWeight: '600',
                            background: '#fef2f2',
                            color: '#dc2626',
                            border: '1px solid #fca5a5',
                            padding: '4px 8px',
                            cursor: 'pointer',
                            borderRadius: '4px'
                          }}
                          title={p.status === 'CANCELLED' ? "Permanently delete cancelled bill" : "Cancel purchase bill"}
                        >
                          <Trash2 size={13} /> {p.status === 'CANCELLED' ? 'Delete' : 'Cancel'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <PaginationBar
          currentPage={currentPage}
          totalItems={report?.total ?? 0}
          pageSize={BILLS_PER_PAGE}
          onPageChange={setCurrentPage}
          itemLabel="purchase bills"
        />
      </div>
      )}

      {/* Payments Made Log Table */}
      {activeTab === 'PAYMENTS' && (() => {
        return (
          <div style={{
            background: 'var(--surface)',
            borderRadius: '8px',
            border: '1px solid var(--border)',
            overflowX: 'auto'
          }}>
            <table style={{ width: '100%', minWidth: '800px', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>VOUCHER #</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>PAYMENT DATE</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>SUPPLIER</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>BILL #</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>MODE</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600 }}>REFERENCE / NOTES</th>
                  <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>AMOUNT PAID (₹)</th>
                </tr>
              </thead>
              <tbody>
                {failed ? null : loading ? (
                  <tr>
                    <td colSpan={7} style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      Loading supplier payments...
                    </td>
                  </tr>
                ) : paymentsMade.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      No supplier payments recorded in this date range.
                    </td>
                  </tr>
                ) : (
                  paymentsMade.map(pmt => (
                    <tr key={pmt.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 16px', fontFamily: 'monospace', fontWeight: 700, color: '#0f766e' }}>
                        {pmt.voucherNo}
                      </td>
                      <td style={{ padding: '10px 16px', color: 'var(--text-muted)' }}>
                        {new Date(pmt.paymentDate).toLocaleDateString('en-IN')}
                      </td>
                      <td style={{ padding: '10px 16px', fontWeight: 600, color: 'var(--text-main)' }}>
                        {pmt.supplierName}
                      </td>
                      <td style={{ padding: '10px 16px', fontFamily: 'monospace', color: '#475569' }}>
                        {pmt.purchaseInvoiceNumber || 'On Account'}
                      </td>
                      <td style={{ padding: '10px 16px' }}>
                        <span style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: pmt.paymentMode === 'CASH' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(59, 130, 246, 0.12)',
                          color: pmt.paymentMode === 'CASH' ? '#047857' : '#1d4ed8'
                        }}>
                          {pmt.paymentMode}
                        </span>
                      </td>
                      <td style={{ padding: '10px 16px', color: 'var(--text-muted)', fontSize: '12px' }}>
                        {pmt.referenceNo || pmt.notes || '—'}
                      </td>
                      <td style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 700, color: '#0f766e' }}>
                        ₹{pmt.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <PaginationBar
              currentPage={currentPage}
              totalItems={report?.total ?? 0}
              pageSize={BILLS_PER_PAGE}
              onPageChange={setCurrentPage}
              itemLabel="payments"
            />
          </div>
        );
      })()}

      {/* Modal: View Purchase Bill Details */}
      {viewingPurchase && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setViewingPurchase(null);
            }
          }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px'
          }}
        >
          <div style={{
            background: '#ffffff',
            borderRadius: '12px',
            width: '100%',
            maxWidth: '750px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#f8fafc'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>
                  Purchase Inward Bill #{viewingPurchase.invoiceNumber}
                </h3>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Supplier: <strong>{viewingPurchase.supplier?.mailTo || viewingPurchase.supplier?.name}</strong> | Date: {new Date(viewingPurchase.purchaseDate).toLocaleDateString('en-IN')}
                </div>
              </div>
              <button
                onClick={() => setViewingPurchase(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {error && (
                <div style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  padding: '10px 14px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  lineHeight: 1.4
                }}>
                  {error}
                </div>
              )}

              {/* Supplier & Bill Info */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', background: '#f8fafc', padding: '12px', borderRadius: '8px', fontSize: '12px' }}>
                <div>
                  <div><strong>Wholesaler / Firm:</strong> {viewingPurchase.supplier?.mailTo || viewingPurchase.supplier?.name}</div>
                  {viewingPurchase.supplier?.mailTo && viewingPurchase.supplier?.name && viewingPurchase.supplier.mailTo !== viewingPurchase.supplier.name && (
                    <div style={{ color: 'var(--text-muted)' }}><strong>Legal / Proprietor:</strong> {viewingPurchase.supplier.name}</div>
                  )}
                  <div><strong>GSTIN:</strong> {viewingPurchase.supplier?.gstin || '—'}</div>
                  <div><strong>Drug License:</strong> {viewingPurchase.supplier?.drugLicenseNo || '—'}</div>
                </div>
                <div>
                  <div><strong>Payment Mode:</strong> {viewingPurchase.paymentMode}</div>
                  <div><strong>Status:</strong> <span style={{ fontWeight: 700 }}>{viewingPurchase.status}</span></div>
                  <div><strong>Recorded By:</strong> {viewingPurchase.createdByUser}</div>
                </div>
              </div>

              {/* Items Table */}
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th style={{ padding: '8px', textAlign: 'left' }}>MEDICINE</th>
                    <th style={{ padding: '8px', textAlign: 'left' }}>BATCH</th>
                    <th style={{ padding: '8px', textAlign: 'left' }}>EXPIRY</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>QTY + FREE</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>PTR (₹)</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>MRP (₹)</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>GST %</th>
                    <th style={{ padding: '8px', textAlign: 'right' }}>TOTAL (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {viewingPurchase.items?.map((item: any) => (
                    <tr key={item.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '8px' }}>
                        <strong>{item.medicineName}</strong>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                          {item.manufacturer ? `${item.manufacturer} • ` : ''}
                          {item.genericName ? `${item.genericName} • ` : ''}
                          {item.sku}
                        </div>
                      </td>
                      <td style={{ padding: '8px', fontFamily: 'monospace', fontWeight: 600 }}>{item.batchNumber}</td>
                      <td style={{ padding: '8px' }}>{new Date(item.expiryDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>
                        {item.conversionFactor > 1 ? (
                          (() => {
                            const str = Math.floor(item.quantity / item.conversionFactor);
                            const tab = item.quantity % item.conversionFactor;
                            const freeStr = item.freeQuantity > 0 ? Math.floor(item.freeQuantity / item.conversionFactor) : 0;
                            const freeTab = item.freeQuantity > 0 ? item.freeQuantity % item.conversionFactor : 0;
                            let mainStr = str > 0 && tab > 0 ? `${str} Str + ${tab} Tab` : (str > 0 ? `${str} Strips` : `${tab} Tabs`);
                            let freeText = '';
                            if (item.freeQuantity > 0) {
                              freeText = ` + ${freeStr > 0 && freeTab > 0 ? `${freeStr} Str + ${freeTab} Tab` : (freeStr > 0 ? `${freeStr} Str` : `${freeTab} Tab`)} Free`;
                            }
                            return (
                              <div>
                                <div style={{ fontWeight: 600 }}>{mainStr}{freeText}</div>
                                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>({item.quantity} total tabs)</div>
                              </div>
                            );
                          })()
                        ) : (
                          `${item.quantity} ${item.freeQuantity > 0 ? `+ ${item.freeQuantity} Free` : ''} ${item.unit}s`
                        )}
                      </td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>₹{item.purchaseRate.toFixed(2)}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>₹{item.mrp.toFixed(2)}</td>
                      <td style={{ padding: '8px', textAlign: 'right' }}>{item.gstRate}%</td>
                      <td style={{ padding: '8px', textAlign: 'right', fontWeight: 600 }}>₹{item.totalAmount.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Total Breakdown */}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <div style={{ width: '280px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12.5px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Taxable Amount:</span>
                    <span>₹{viewingPurchase.taxableAmount?.toFixed(2)}</span>
                  </div>
                  {viewingPurchase.igstAmount > 0 ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>IGST (Integrated Tax):</span>
                      <span>₹{viewingPurchase.igstAmount?.toFixed(2)}</span>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>CGST (Central Tax):</span>
                        <span>₹{viewingPurchase.cgstAmount?.toFixed(2)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>SGST (State Tax):</span>
                        <span>₹{viewingPurchase.sgstAmount?.toFixed(2)}</span>
                      </div>
                    </>
                  )}
                  {viewingPurchase.roundOff !== 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Round Off:</span>
                      <span>₹{viewingPurchase.roundOff?.toFixed(2)}</span>
                    </div>
                  )}
                  <div style={{ borderTop: '1px solid var(--border)', paddingTop: '6px', display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: '14px' }}>
                    <span>Grand Total:</span>
                    <span style={{ color: 'var(--brand-primary)' }}>₹{viewingPurchase.totalAmount?.toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#16a34a' }}>
                    <span>Paid:</span>
                    <span>₹{viewingPurchase.paidAmount?.toFixed(2)}</span>
                  </div>
                  {viewingPurchase.totalAmount > viewingPurchase.paidAmount && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626', fontWeight: 600 }}>
                      <span>Balance Due:</span>
                      <span>₹{(viewingPurchase.totalAmount - viewingPurchase.paidAmount).toFixed(2)}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Vouchers Table */}
              {viewingPurchase.payments && viewingPurchase.payments.length > 0 && (
                <div style={{ marginTop: '16px', borderTop: '1px solid #e2e8f0', paddingTop: '12px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Payment Vouchers Recorded ({viewingPurchase.payments.length})</span>
                    <span style={{ fontSize: '12px', color: '#16a34a', fontWeight: 800 }}>Total Paid: ₹{viewingPurchase.paidAmount?.toFixed(2)}</span>
                  </div>
                  <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse', background: '#f8fafc', borderRadius: '6px', overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                    <thead>
                      <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0', color: '#475569', textAlign: 'left' }}>
                        <th style={{ padding: '6px 8px' }}>Date</th>
                        <th style={{ padding: '6px 8px' }}>Voucher #</th>
                        <th style={{ padding: '6px 8px' }}>Mode</th>
                        <th style={{ padding: '6px 8px' }}>Ref / Notes</th>
                        <th style={{ padding: '6px 8px', textAlign: 'right' }}>Amount (₹)</th>
                        <th style={{ padding: '6px 8px', textAlign: 'center', width: '50px' }}>Void</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewingPurchase.payments.map((pmt: any) => (
                        <tr key={pmt.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ padding: '6px 8px', color: '#64748b', whiteSpace: 'nowrap' }}>
                            {new Date(pmt.paymentDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </td>
                          <td style={{ padding: '6px 8px', fontWeight: 700, fontFamily: 'monospace', color: '#0f172a' }}>{pmt.voucherNo}</td>
                          <td style={{ padding: '6px 8px', color: '#475569' }}>{pmt.paymentMode}</td>
                          <td style={{ padding: '6px 8px', color: '#64748b' }}>{pmt.notes || pmt.referenceNo || '—'}</td>
                          <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700, color: '#16a34a' }}>
                            ₹{Number(pmt.amount).toFixed(2)}
                          </td>
                          <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleVoidPayment(pmt.id, pmt.voucherNo, Number(pmt.amount))}
                              title="Void / Delete this payment voucher"
                              style={{
                                background: '#fee2e2',
                                border: '1px solid #fca5a5',
                                color: '#b91c1c',
                                cursor: 'pointer',
                                padding: '3px 6px',
                                borderRadius: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div style={{
              padding: '12px 20px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: '#f8fafc'
            }}>
              {viewingPurchase.status !== 'PAID' ? (
                <button
                  onClick={() => {
                    const remaining = Math.max(0, viewingPurchase.totalAmount - viewingPurchase.paidAmount);
                    setPaymentAmount(remaining > 0 ? String(remaining) : '');
                    setShowPaymentModal(true);
                  }}
                  className="btn btn-primary btn-sm"
                  style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  <CreditCard size={14} /> Record Payment
                </button>
              ) : (
                <div style={{ fontSize: '12px', color: '#16a34a', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle2 size={14} /> Fully Paid
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {viewingPurchase.status !== 'CANCELLED' && (
                  <button
                    onClick={() => {
                      const id = viewingPurchase.id;
                      setViewingPurchase(null);
                      setEditingPurchaseId(id);
                      setShowNewPurchase(true);
                    }}
                    className="btn btn-sm"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: '#eff6ff',
                      color: '#2563eb',
                      border: '1px solid #bfdbfe'
                    }}
                  >
                    <Edit2 size={14} /> Edit Bill
                  </button>
                )}
                <button
                  onClick={() => handleDeletePurchase(viewingPurchase.id, viewingPurchase.invoiceNumber)}
                  className="btn btn-sm"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: '#fef2f2',
                    color: '#dc2626',
                    border: '1px solid #fca5a5',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <Trash2 size={14} /> {viewingPurchase.status === 'CANCELLED' ? 'Delete Bill' : 'Cancel Bill'}
                </button>
                <button
                  onClick={() => setViewingPurchase(null)}
                  className="btn btn-secondary btn-sm"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Record Payment Towards Purchase */}
      {showPaymentModal && viewingPurchase && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowPaymentModal(false);
            }
          }}
          style={{ zIndex: 10000 }}
        >
          <div className="modal-card" style={{ maxWidth: '400px', width: '100%' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Record Payment to Supplier</h3>
              <button
                onClick={() => setShowPaymentModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden', margin: 0 }}>
              <div className="modal-form-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ fontSize: '12px', color: '#64748b' }}>
                    Supplier: <strong style={{ color: '#0f172a' }}>{viewingPurchase.supplier?.mailTo || viewingPurchase.supplier?.name}</strong>
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Bill Grand Total:</span>
                    <strong style={{ color: '#0f172a' }}>₹{viewingPurchase.totalAmount.toFixed(2)}</strong>
                  </div>
                  <div style={{ fontSize: '12px', color: '#16a34a', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Already Paid:</span>
                    <strong>₹{viewingPurchase.paidAmount.toFixed(2)}</strong>
                  </div>
                  <div style={{ fontSize: '13px', color: '#dc2626', fontWeight: 700, display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #cbd5e1', paddingTop: '4px', marginTop: '2px' }}>
                    <span>Balance Due:</span>
                    <span>₹{(viewingPurchase.totalAmount - viewingPurchase.paidAmount).toFixed(2)}</span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div className="form-group">
                    <label className="label">Payment Date *</label>
                    <input
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="input"
                    />
                  </div>
                  <div className="form-group">
                    <label className="label">Payment Mode</label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value as any)}
                      className="input"
                    >
                      <option value="CASH">Cash</option>
                      <option value="BANK_TRANSFER">Bank Transfer / NEFT</option>
                      <option value="UPI">UPI</option>
                      <option value="CHEQUE">Cheque</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label className="label" style={{ margin: 0 }}>Payment Amount (₹) *</label>
                    <button
                      type="button"
                      onClick={() => setPaymentAmount((viewingPurchase.totalAmount - viewingPurchase.paidAmount).toFixed(2))}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#2563eb',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        padding: 0
                      }}
                    >
                      Pay Full (₹{(viewingPurchase.totalAmount - viewingPurchase.paidAmount).toFixed(2)})
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={viewingPurchase.totalAmount - viewingPurchase.paidAmount}
                    required
                    placeholder="Enter amount to pay"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    className="input"
                    autoFocus
                  />
                </div>

                <div className="form-group">
                  <label className="label">Reference / UTR / Cheque # (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. UPI Ref / UTR / Cheque number"
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    className="input"
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="btn btn-secondary btn-sm"
                  style={{ minWidth: '80px' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordingPayment}
                  className="btn btn-primary btn-sm"
                  style={{ minWidth: '120px' }}
                >
                  {recordingPayment ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
