import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { getLocalDateString } from '../utils/dateUtils';
import { TaxInvoiceModal } from '../components/TaxInvoiceModal';

import {
  ShoppingCart,
  Plus,
  Trash2,
  Search,
  User,
  Phone,
  Stethoscope,
  Receipt,
  Save,
  Printer,
  X,
  CreditCard,
  Building2,
  Sparkles,
  Layers,
  ChevronDown,
  ArrowRight,
  Pill,
  Clock,
  RefreshCw,
  Edit3
} from 'lucide-react';

interface MedicineItem {
  id: string;
  name: string;
  sku: string;
  genericName?: string | null;
  unit: string;
  conversionFactor: number;
  gstRate: number;
  totalStock: number;
  batches: Array<{
    id: string;
    batchNumber: string;
    expiryDate: string;
    mrp: number;
    ptr: number;
    pts: number;
    currentStock: number;
    conversionFactor?: number;
  }>;
}

interface CustomerParty {
  id: string;
  name: string;
  mailTo?: string | null;
  type: string;
  station?: string | null;
  phone?: string | null;
  address?: string | null;
  gstin?: string | null;
  drugLicenseNo?: string | null;
  defaultDoctorName?: string | null;
  defaultDoctorRegNo?: string | null;
  isCash: boolean;
  outstandingBalance: number;
}

interface SaleLineItem {
  itemId: string;
  medicineName: string;
  genericName?: string | null;
  sku: string;
  pack: string;
  conversionFactor: number;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  currentStock: number;
  strips: number; // STRI (Full strips)
  looseQty: number; // TAB. (Loose tablets/units)
  quantity: number; // Total units = (strips * conversionFactor) + looseQty
  freeQuantity: number;
  unitPrice: number; // Rate per strip / pack
  mrp: number;
  discountPercent: number;
  gstRate: number;
  taxableAmount: number;
  gstAmount: number;
  totalAmount: number;
}

interface POSBillingProps {
  onBack: () => void;
  onInvoiceCreated?: () => void;
  editingInvoiceId?: string | null;
}

export default function POSBilling({ onBack, onInvoiceCreated, editingInvoiceId }: POSBillingProps) {
  const { activeCompany } = useAuth();

  // Search & Master Data
  const [items, setItems] = useState<MedicineItem[]>([]);
  const [customers, setCustomers] = useState<CustomerParty[]>([]);
  const [nextInvoiceNo, setNextInvoiceNo] = useState('');
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Form Header State (Unified Account / Ledger Architecture)
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerParty | null>(null);
  const [customerName, setCustomerName] = useState('Cash Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [patientAddress, setPatientAddress] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [buyerDlNo, setBuyerDlNo] = useState('');
  const [buyerState, setBuyerState] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [doctorRegNo, setDoctorRegNo] = useState('');
  const [patientName, setPatientName] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);

  // Auto-detect B2B Wholesale vs B2C Retail based on Account / GSTIN
  const isB2B = Boolean(
    (customerGstin && customerGstin.trim().length >= 10) ||
    (selectedCustomer?.gstin && selectedCustomer.gstin.trim().length >= 10)
  );
  const saleType: 'B2C' | 'B2B' = isB2B ? 'B2B' : 'B2C';

  // Standard Indian State Codes for GSTIN
  const GST_STATE_MAP: Record<string, string> = {
    '01': 'JAMMU & KASHMIR',
    '02': 'HIMACHAL PRADESH',
    '03': 'PUNJAB',
    '04': 'CHANDIGARH',
    '05': 'UTTARAKHAND',
    '06': 'HARYANA',
    '07': 'DELHI',
    '08': 'RAJASTHAN',
    '09': 'UTTAR PRADESH',
    '10': 'BIHAR',
    '11': 'SIKKIM',
    '12': 'ARUNACHAL PRADESH',
    '13': 'NAGALAND',
    '14': 'MANIPUR',
    '15': 'MIZORAM',
    '16': 'TRIPURA',
    '17': 'MEGHALAYA',
    '18': 'ASSAM',
    '19': 'WEST BENGAL',
    '20': 'JHARKHAND',
    '21': 'ODISHA',
    '22': 'CHHATTISGARH',
    '23': 'MADHYA PRADESH',
    '24': 'GUJARAT',
    '27': 'MAHARASHTRA',
    '29': 'KARNATAKA',
    '30': 'GOA',
    '32': 'KERALA',
    '33': 'TAMIL NADU',
    '36': 'TELANGANA',
    '37': 'ANDHRA PRADESH',
    '38': 'LADAKH'
  };

  const handleGstinChange = (rawVal: string) => {
    const clean = rawVal.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15);
    setCustomerGstin(clean);

    if (clean.length >= 2) {
      const code = clean.slice(0, 2);
      const stName = GST_STATE_MAP[code];
      if (stName) {
        setBuyerState(stName);
        const compState = (activeCompany?.state || 'UTTAR PRADESH').toUpperCase();
        const isOutside = !compState.includes(stName) && !stName.includes(compState);
        setIsInterState(isOutside);
      }
    } else {
      setBuyerState('');
    }
  };

  // Invoice Date & Payment
  const [invoiceDate, setInvoiceDate] = useState(getLocalDateString());
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'CARD' | 'CREDIT'>('CASH');
  const [billDiscountPct, setBillDiscountPct] = useState<number>(0);
  const [manualDiscountOverride, setManualDiscountOverride] = useState(false);
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [isInterState, setIsInterState] = useState(false);
  const [isGstBill, setIsGstBill] = useState(false);
  const [notes, setNotes] = useState('');

  // Invoice Items
  const [invoiceItems, setInvoiceItems] = useState<SaleLineItem[]>([]);
  const [medicineSearch, setMedicineSearch] = useState('');
  const [showMedicineDropdown, setShowMedicineDropdown] = useState(false);
  const [selectedMedIndex, setSelectedMedIndex] = useState<number>(0);
  const [activeRowIndex, setActiveRowIndex] = useState<number>(0);

  // Status & Print Modals
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdInvoice, setCreatedInvoice] = useState<any | null>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);

  const medicineInputRef = useRef<HTMLInputElement>(null);
  const medicineDropdownRef = useRef<HTMLDivElement>(null);
  const stripsInputRefs = useRef<{ [key: number]: HTMLInputElement | null }>({});
  const patientInputRef = useRef<HTMLInputElement>(null);
  const doctorInputRef = useRef<HTMLInputElement>(null);

  // Filter medicines for live search
  const filteredMedicines: MedicineItem[] = useMemo(() => {
    const q = (medicineSearch || '').trim().toLowerCase();
    if (!q) return [];
    return (items || [])
      .filter(i => {
        if (!i) return false;
        const nameMatch = (i.name || '').toLowerCase().includes(q);
        const genMatch = Boolean(i.genericName && (i.genericName || '').toLowerCase().includes(q));
        const skuMatch = Boolean(i.sku && (i.sku || '').toLowerCase().includes(q));
        return nameMatch || genMatch || skuMatch;
      })
      .slice(0, 40);
  }, [items, medicineSearch]);

  // Stable ref to always invoke latest handleSaveInvoice from keyboard shortcuts (F2 / Ctrl+Enter)
  const handleSaveInvoiceRef = useRef<() => void>(() => {});
  // Track whether items were modified during an Edit so old untouched bills keep their saved discount,
  // while item edits still trigger the > ₹500 10% auto-discount rule cleanly.
  const hasEditedItemsRef = useRef(false);
  const submittingRef = useRef(false);


  // Stable idempotency key for the current bill (rotated after each successful save)
  // Using a ref so the same key is reused across all retry attempts for one bill action.
  const posIdempotencyKeyRef = useRef<string>(`pos-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`);

  // Dropdown scroll & keyboard navigation protection (prevents mouse hover collision when scrolling)
  const isKeyboardNavRef = useRef(false);
  const keyboardTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Keep highlighted medicine cleanly and comfortably in view when navigating with arrow keys
  useEffect(() => {
    if (showMedicineDropdown && medicineDropdownRef.current) {
      const container = medicineDropdownRef.current;
      const activeEl = container.querySelector(`[data-med-index="${selectedMedIndex}"]`) as HTMLElement;
      if (activeEl) {
        if (selectedMedIndex === 0) {
          container.scrollTop = 0;
          return;
        }
        if (selectedMedIndex === filteredMedicines.length - 1) {
          container.scrollTop = container.scrollHeight;
          return;
        }

        const containerRect = container.getBoundingClientRect();
        const activeRect = activeEl.getBoundingClientRect();

        // 16px buffer ensures the item has comfortable breathing room and is NEVER half-cut off
        const BUFFER = 16;

        if (activeRect.bottom > containerRect.bottom - BUFFER) {
          container.scrollTop += (activeRect.bottom - containerRect.bottom + BUFFER);
        } else if (activeRect.top < containerRect.top + BUFFER) {
          container.scrollTop -= (containerRect.top - activeRect.top + BUFFER);
        }
      }
    }
  }, [selectedMedIndex, showMedicineDropdown, filteredMedicines.length]);

  useEffect(() => {
    loadMasterData();
  }, [activeCompany?.id, editingInvoiceId]);

  const loadMasterData = async () => {
    if (!activeCompany) return;
    try {
      setLoadingInitial(true);
      setError(null);

      const [itemsRes, partiesRes, nextNumRes] = await Promise.all([
        api.get<{ items: MedicineItem[] }>('/api/items?limit=2000', {
          companyId: activeCompany.id
        }).catch(err => {
          console.warn('Failed to fetch items:', err);
          return { items: [] };
        }),
        api.get<{ parties: CustomerParty[] }>('/api/parties', {
          companyId: activeCompany.id
        }).catch(err => {
          console.warn('Failed to fetch ledger parties:', err);
          return { parties: [] };
        }),
        api.get<{ invoiceNumber: string }>('/api/invoices/next-number', {
          companyId: activeCompany.id
        }).catch(err => {
          console.warn('Failed to fetch next invoice number:', err);
          return { invoiceNumber: `INV-${new Date().getFullYear()}-0001` };
        })
      ]);

      setItems(itemsRes.items || []);
      setCustomers(partiesRes.parties || []);
      setNextInvoiceNo(nextNumRes.invoiceNumber || `INV-${new Date().getFullYear()}-0001`);

      if (editingInvoiceId) {
        const editRes = await api.get<{ invoice: any }>(`/api/invoices/${editingInvoiceId}`, {
          companyId: activeCompany.id
        });

        const inv = editRes.invoice;
        if (inv) {
          hasEditedItemsRef.current = false;
          setManualDiscountOverride(false);
          setNextInvoiceNo(inv.invoiceNumber);
          setInvoiceDate(inv.invoiceDate ? getLocalDateString(new Date(inv.invoiceDate)) : getLocalDateString());

          const linkedPartyId = inv.partyId || inv.party?.id;
          const foundParty = linkedPartyId && partiesRes.parties
            ? partiesRes.parties.find((p: CustomerParty) => p.id === linkedPartyId)
            : (inv.party || null);

          const isCashParty = !foundParty || Boolean(foundParty.isCash);
          if (foundParty) {
            setSelectedCustomer(foundParty);
          } else {
            const cashParty = partiesRes.parties?.find((p: CustomerParty) => p.isCash) || null;
            setSelectedCustomer(cashParty);
          }

          if (isCashParty) {
            // Keep Account / Party as "Cash Customer", put walk-in patient name in Customer Name
            setCustomerName(foundParty?.name || 'Cash Customer');
            setPatientName(
              inv.patientName ||
              (inv.customerName && inv.customerName !== 'Cash Customer' ? inv.customerName : '')
            );
          } else {
            setCustomerName(foundParty.name || inv.customerName || 'Cash Customer');
            setPatientName(inv.patientName || '');
          }

          setCustomerPhone(inv.customerPhone || '');
          setPatientAddress(inv.patientAddress || inv.customerAddress || '');
          setCustomerGstin(inv.customerGstin || '');
          if (inv.customerGstin && inv.customerGstin.trim().length >= 10) {
            handleGstinChange(inv.customerGstin);
            setIsGstBill(true);
          }
          setDoctorName(inv.doctorName || '');
          setDoctorRegNo(inv.doctorRegNo || '');
          setPaymentMode((inv.paymentMode as any) || 'CASH');
          setBillDiscountPct(Number(inv.billDiscountPct) || 0);
          setPaidAmount(String(inv.paidAmount ?? ''));
          setNotes(inv.notes || '');
          setIsGstBill(Number(inv.totalTax || 0) > 0 || Boolean(inv.customerGstin));

          if (inv.items && Array.isArray(inv.items)) {
            const mappedItems: SaleLineItem[] = inv.items.map((i: any) => {
              const matchedItem = itemsRes.items?.find((m: MedicineItem) => m.id === (i.itemId || i.item?.id));
              const matchedBatch = matchedItem?.batches?.find((b: any) => b.id === (i.batchId || i.batch?.id));

              const strips = i.strips || 0;
              const loose = i.looseQty || 0;
              const factor = matchedBatch?.conversionFactor || i.conversionFactor || matchedItem?.conversionFactor || 1;
              const unitPrice = Number(i.unitPrice || 0);
              const discPct = Number(i.discountPercent || 0);
              const gstRate = Number(i.gstRate || 0);

              const lineGross = (strips * unitPrice) + (loose * (unitPrice / factor));
              const lineDisc = (lineGross * discPct) / 100;
              const lineTaxable = Math.max(0, lineGross - lineDisc);
              const lineGst = (lineTaxable * gstRate) / 100;
              const lineTotal = lineTaxable + lineGst;

              return {
                itemId: i.itemId || i.item?.id || '',
                medicineName: i.medicineName || i.item?.name || matchedItem?.name || 'Medicine Item',
                genericName: i.genericName || i.item?.genericName || matchedItem?.genericName || '',
                sku: i.sku || i.item?.sku || matchedItem?.sku || '',
                pack: i.pack || `${factor} TAB`,
                conversionFactor: factor,
                batchId: i.batchId || i.batch?.id || matchedBatch?.id || '',
                batchNumber: i.batchNumber || i.batch?.batchNumber || matchedBatch?.batchNumber || 'BATCH',
                expiryDate: i.expiryDate || i.batch?.expiryDate || matchedBatch?.expiryDate || '',
                currentStock: matchedBatch?.currentStock || 999,
                strips,
                looseQty: loose,
                quantity: (strips * factor) + loose,
                freeQuantity: i.freeQuantity || 0,
                unitPrice,
                mrp: Number(i.mrp || 0),
                discountPercent: discPct,
                gstRate,
                taxableAmount: Math.round(lineTaxable * 100) / 100,
                gstAmount: Math.round(lineGst * 100) / 100,
                totalAmount: Math.round(lineTotal * 100) / 100
              };
            });
            setInvoiceItems(mappedItems);
          }
        }
      } else {
        // Default to cash customer if available
        const cashParty = partiesRes.parties?.find((p: CustomerParty) => p.isCash);
        if (cashParty && !accountEdited.current) {
          setSelectedCustomer(cashParty);
          setCustomerName(cashParty.name);
        }
      }
    } catch (err: any) {
      console.error('Failed to load POS master data:', err);
      setError('Could not load inventory items. Please check connection.');
    } finally {
      setLoadingInitial(false);
      if (editingInvoiceId) medicineInputRef.current?.focus();
    }
  };

  // Switch whole bill between GST (Tax Invoice) and Non-GST (Retail Bill)
  const handleToggleGstBill = (enable: boolean) => {
    setIsGstBill(enable);
    setInvoiceItems(prev => prev.map(item => {
      const origMed = items.find(m => m.id === item.itemId);
      const newGstRate = enable
        ? (origMed?.gstRate !== undefined && !isNaN(Number(origMed.gstRate)) ? Number(origMed.gstRate) : 5.0)
        : 0;

      const strips = item.strips || 0;
      const loose = item.looseQty || 0;
      const factor = item.conversionFactor || 1;
      const pricePerStrip = item.unitPrice || 0;
      const discPct = item.discountPercent || 0;

      // Bug 4 Fix: Use integer-cent arithmetic to avoid floating-point drift
      const lineGrossCents = Math.round(strips * pricePerStrip * 100) + Math.round(loose * (pricePerStrip / factor) * 100);
      const lineDiscCents = Math.round((lineGrossCents * discPct) / 100);
      const lineTaxableCents = Math.max(0, lineGrossCents - lineDiscCents);
      const lineGstCents = Math.round((lineTaxableCents * newGstRate) / 100);
      const lineTotalCents = lineTaxableCents + lineGstCents;

      const lineGross = lineGrossCents / 100;
      const lineDisc = lineDiscCents / 100;
      const lineTaxable = lineTaxableCents / 100;
      const lineGst = lineGstCents / 100;
      const lineTotal = lineTotalCents / 100;

      return {
        ...item,
        gstRate: newGstRate,
        taxableAmount: Math.round(lineTaxable * 100) / 100,
        gstAmount: Math.round(lineGst * 100) / 100,
        totalAmount: Math.round(lineTotal * 100) / 100
      };
    }));
  };

  // When multiple batches exist, require an explicit choice.
  const handleSelectItem = (item: MedicineItem) => {
    const availableBatches = item.batches || [];
    if (availableBatches.length === 0) {
      setError(`"${item.name}" does not have any registered batch. Please add an opening batch in Medicine Catalog.`);
      return;
    }

    const batch = availableBatches.length === 1 ? availableBatches[0] : null;
    const factor = batch?.conversionFactor || item.conversionFactor || 1;
    const gstRate = isGstBill ? Number(item.gstRate ?? 5) : 0;

    const newItem: SaleLineItem = {
      itemId: item.id,
      medicineName: item.name,
      genericName: item.genericName,
      sku: item.sku,
      pack: factor > 1 ? `${factor} ${item.unit}` : item.unit,
      conversionFactor: factor,
      batchId: batch?.id ?? '',
      batchNumber: batch?.batchNumber ?? '',
      expiryDate: batch?.expiryDate ?? '',
      currentStock: batch?.currentStock ?? 0,
      strips: 0,
      looseQty: 0,
      quantity: 0,
      freeQuantity: 0,
      unitPrice: Number(batch?.mrp) || Number(batch?.pts) || 0,
      mrp: Number(batch?.mrp) || 0,
      discountPercent: 0,
      gstRate,
      taxableAmount: 0,
      gstAmount: 0,
      totalAmount: 0
    };

    hasEditedItemsRef.current = true;
    const newIdx = invoiceItems.length;
    setInvoiceItems([...invoiceItems, newItem]);
    setActiveRowIndex(newIdx);
    setMedicineSearch('');
    setShowMedicineDropdown(false);
    setSelectedMedIndex(0);
    setError(null);

    setDraftOpen(false);
    pendingLine.current = newIdx;
  };

  const pendingLine = useRef<number | null>(null);
  React.useLayoutEffect(() => {
    const index = pendingLine.current;
    if (index === null) return;
    pendingLine.current = null;
    (batchRefs.current[index] ?? stripsInputRefs.current[index])?.focus();
  }, [invoiceItems.length]);

  // Update specific field in item row
  const updateLineItem = (index: number, updates: Partial<SaleLineItem>) => {
    hasEditedItemsRef.current = true;
    setInvoiceItems(prev => {
      const updated = [...prev];
      const item = { ...updated[index], ...updates };

      const strips = Math.max(0, item.strips || 0);
      const loose = Math.max(0, item.looseQty || 0);
      const factor = item.conversionFactor || 1;
      const totalUnits = (strips * factor) + loose;

      const pricePerStrip = Math.max(0, item.unitPrice);
      const discPct = Math.max(0, Math.min(100, item.discountPercent));
      const gstRate = Math.max(0, item.gstRate ?? 0);

      // Price calculation: full strips * strip price + loose tablets * per tablet price
      const lineGross = (strips * pricePerStrip) + (loose * (pricePerStrip / factor));
      const lineDisc = (lineGross * discPct) / 100;
      const lineTaxable = Math.max(0, lineGross - lineDisc);
      const lineGst = (lineTaxable * gstRate) / 100;
      const lineTotal = lineTaxable + lineGst;

      item.strips = strips;
      item.looseQty = loose;
      item.quantity = totalUnits;
      item.unitPrice = pricePerStrip;
      item.discountPercent = discPct;
      item.gstRate = gstRate;
      item.taxableAmount = Math.round(lineTaxable * 100) / 100;
      item.gstAmount = Math.round(lineGst * 100) / 100;
      item.totalAmount = Math.round(lineTotal * 100) / 100;

      updated[index] = item;
      return updated;
    });
  };

  const removeLineItem = (index: number) => {
    hasEditedItemsRef.current = true;
    setFinished(false);
    setInvoiceItems(prev => prev.filter((_, i) => i !== index));
    if (activeRowIndex >= invoiceItems.length - 1) {
      setActiveRowIndex(Math.max(0, invoiceItems.length - 2));
    }
  };

  // Financial Calculations
  const valueOfGoods = invoiceItems.reduce((sum, item) => sum + (item.strips * item.unitPrice + item.looseQty * (item.unitPrice / (item.conversionFactor || 1))), 0);
  const totalItemDiscount = invoiceItems.reduce((sum, item) => {
    const factor = item.conversionFactor || 1;
    const lineGross = (item.strips * item.unitPrice) + (item.looseQty * (item.unitPrice / factor));
    return sum + ((lineGross * item.discountPercent) / 100);
  }, 0);
  const grossTaxable = Math.max(0, valueOfGoods - totalItemDiscount);

  // Auto-apply 10% when grossTaxable > 500 on new bills OR once items are modified during an edit.
  // Round grossTaxable to paise so float noise (e.g. 500.0000001) doesn't flicker.
  const roundedGrossTaxable = Math.round(grossTaxable * 100) / 100;
  const autoDiscountEligible = roundedGrossTaxable > 500;

  useEffect(() => {
    if (!manualDiscountOverride && (!editingInvoiceId || hasEditedItemsRef.current)) {
      if (autoDiscountEligible) {
        setBillDiscountPct(10);
      } else {
        setBillDiscountPct(0);
      }
    }
  }, [roundedGrossTaxable, manualDiscountOverride, editingInvoiceId, autoDiscountEligible]);

  const billDiscountAmt = Math.round(((grossTaxable * Math.max(0, Math.min(100, billDiscountPct))) / 100) * 100) / 100;
  const netTaxable = Math.round(Math.max(0, grossTaxable - billDiscountAmt) * 100) / 100;

  const discountMultiplier = 1 - (Math.max(0, Math.min(100, billDiscountPct)) / 100);
  const totalGstAmount = invoiceItems.reduce((sum, item) => {
    const effectiveTaxable = item.taxableAmount * discountMultiplier;
    return sum + ((effectiveTaxable * (item.gstRate || 0)) / 100);
  }, 0);

  const cgstAmount = isInterState ? 0 : totalGstAmount / 2;
  const sgstAmount = isInterState ? 0 : totalGstAmount / 2;
  const igstAmount = isInterState ? totalGstAmount : 0;

  const rawGrandTotal = netTaxable + totalGstAmount;
  const grandTotal = Math.round(rawGrandTotal);
  const roundOff = Math.round((grandTotal - rawGrandTotal) * 100) / 100;

  const numericPaid = Number(paidAmount);
  const paidRef = useRef<HTMLInputElement>(null);
  const looseRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const batchRefs = useRef<Record<number, HTMLSelectElement | null>>({});
  const [finished, setFinished] = useState(false);
  const [draftOpen, setDraftOpen] = useState(true);
  const draftFocus = useRef(false);
  const openDraft = () => {
    setFinished(false);
    if (draftOpen || !invoiceItems.length) medicineInputRef.current?.focus();
    else {
      draftFocus.current = true;
      setDraftOpen(true);
    }
  };
  React.useLayoutEffect(() => {
    if (draftOpen && draftFocus.current) {
      draftFocus.current = false;
      medicineInputRef.current?.focus();
    }
  }, [draftOpen]);
  const endRequested = medicineSearch.trim().toLowerCase() === 'end' && invoiceItems.length > 0;

  const focusQuantity = (index: number) => {
    setActiveRowIndex(index);
    if (!invoiceItems[index]?.batchId && batchRefs.current[index]) batchRefs.current[index]?.focus();
    else stripsInputRefs.current[index]?.focus();
  };

  const reviewLines = () => {
    const index = invoiceItems.findIndex(line => !line.batchId || !Number.isSafeInteger(line.quantity) || line.quantity <= 0);
    if (index < 0) return true;
    setError('Select a batch and enter strips or loose tablets for ' + invoiceItems[index].medicineName + '.');
    setFinished(false);
    focusQuantity(index);
    return false;
  };

  const finishList = () => {
    setShowMedicineDropdown(false);
    setMedicineSearch('');
    if (!reviewLines()) return;
    setError(null);
    setDraftOpen(false);
    setFinished(true);
    paidRef.current?.focus();
  };

  const backFromLine = (index: number) => {
    if (invoiceItems[index].quantity || invoiceItems[index].freeQuantity) return;
    removeLineItem(index);
    setError(null);
    if (index > 0) {
      setActiveRowIndex(index - 1);
      looseRefs.current[index - 1]?.focus();
    } else openDraft();
  };

  const quantityKey = (e: React.KeyboardEvent<HTMLInputElement>, index: number, loose: boolean) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (!invoiceItems[index].batchId) return focusQuantity(index);
      if (!loose) return looseRefs.current[index]?.focus();
      if (!invoiceItems[index].quantity) {
        setError('Enter strips or loose tablets before continuing.');
        return focusQuantity(index);
      }
      setError(null);
      if (index + 1 < invoiceItems.length) return focusQuantity(index + 1);
      openDraft();
    } else if (e.key === 'Backspace' && !e.currentTarget.value && !e.currentTarget.validity.badInput) {
      e.preventDefault();
      if (e.repeat) return;
      if (loose) return stripsInputRefs.current[index]?.focus();
      const line = invoiceItems[index];
      if (line.looseQty) return looseRefs.current[index]?.focus();
      backFromLine(index);
    }
  };

  // Change = how much cash to return to patient (when they overpay)
  const changeToReturn = Math.max(0, numericPaid - grandTotal);
  const balanceDue = Math.max(0, grandTotal - numericPaid);

  const nameRef = useRef<HTMLInputElement>(null);
  const mobileRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const registrationRef = useRef<HTMLInputElement>(null);
  const movedBack = useRef(false);
  const accountEdited = useRef(false);
  const choosingAccount = useRef(false);
  const [accountIndex, setAccountIndex] = useState(-1);
  const accountList = useRef<HTMLDivElement>(null);
  const accountMatches = (customers || [])
    .filter(c => {
      if (!c || c.isCash) return false;
      const q = (customerName || '').trim().toLowerCase();
      if (!q || q === 'cash customer') return true;
      const nameMatch = (c.name || '').toLowerCase().includes(q) || (c.mailTo || '').toLowerCase().includes(q);
      const gstinMatch = Boolean(c.gstin && c.gstin.toLowerCase().includes(q));
      const phoneMatch = Boolean(c.phone && c.phone.includes(customerName));
      const stationMatch = Boolean(c.station && c.station.toLowerCase().includes(q));
      return nameMatch || gstinMatch || phoneMatch || stationMatch;
    })
    .slice(0, 15);
  useEffect(() => {
    accountList.current?.querySelector('[data-party-index="' + accountIndex + '"]')?.scrollIntoView({block:'nearest'});
  }, [accountIndex]);

  const fillParty = (c: CustomerParty) => {
    setSelectedCustomer(c);
    setCustomerName(c.name);
    if (!patientName) setPatientName(c.name);
    if (c.phone) setCustomerPhone(c.phone);
    if (c.address) setPatientAddress(c.address);
    if (c.gstin) {
      handleGstinChange(c.gstin);
      setIsGstBill(true);
    } else {
      setCustomerGstin('');
      setBuyerState('');
    }
    if (c.drugLicenseNo) setBuyerDlNo(c.drugLicenseNo);
    if (c.defaultDoctorName) setDoctorName(c.defaultDoctorName);
    if (c.defaultDoctorRegNo) setDoctorRegNo(c.defaultDoctorRegNo);
  };

  const chooseAccount = (party: CustomerParty | null) => {
    accountEdited.current = true;
    if (party) fillParty(party);
    else {
      const cash = customers.find(c => c.isCash) || null;
      setSelectedCustomer(cash);
      setCustomerName(cash?.name || 'Cash Customer');
      setCustomerGstin('');
      setBuyerDlNo('');
    }
    choosingAccount.current = true;
    nameRef.current?.focus();
    choosingAccount.current = false;
  };

  const navigateSale = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const fields = [patientInputRef, nameRef, mobileRef, addressRef, doctorInputRef, registrationRef, medicineInputRef];
    const index = fields.findIndex(field => field.current === e.currentTarget);
    if (index < 0) return;
    if (!e.repeat) movedBack.current = false;
    if (e.key === 'Backspace' && movedBack.current) {
      e.preventDefault();
      return;
    }
    if (index === 0) {
      if (e.key === 'Escape') {
        setShowCustomerDropdown(false);
        setAccountIndex(-1);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setShowCustomerDropdown(true);
        setAccountIndex(i => Math.min(accountMatches.length, Math.max(0, i < 0
          ? (accountMatches.length && customerName !== 'Cash Customer' ? 1 : 0)
          : i + (e.key === 'ArrowDown' ? 1 : -1))));
        return;
      }
    }
    if (e.key === 'Backspace' && !e.currentTarget.value && index > 0) {
      e.preventDefault();
      if (!e.repeat) {
        movedBack.current = true;
        fields[index - 1].current?.focus();
      }
    } else if (e.key === 'Enter' && index < fields.length - 1) {
      e.preventDefault();
      if (e.repeat) return;
      if (index === 0 && showCustomerDropdown && accountIndex >= 0 && accountIndex <= accountMatches.length) {
        chooseAccount(accountIndex === 0 ? null : accountMatches[accountIndex - 1]);
      } else if (index === fields.length - 2) openDraft();
      else fields[index + 1].current?.focus();
    }
  };

  // Keyboard Navigation: F1 (Doctor), F2 (Patient/Complete), F3 (Search), Alt+S (Sales)
  // Always invokes handleSaveInvoiceRef.current so billDiscountPct / patientName / paidAmount are NEVER stale.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'F1') {
        e.preventDefault();
        doctorInputRef.current?.focus();
      } else if (e.key === 'F2') {
        e.preventDefault();
        if (invoiceItems.length > 0 && !submittingRef.current) {
          handleSaveInvoiceRef.current();
        } else {
          patientInputRef.current?.focus();
        }
      } else if (e.key === 'F3') {
        e.preventDefault();
        openDraft();
      } else if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        if (invoiceItems.length > 0 && !submittingRef.current) {
          handleSaveInvoiceRef.current();
        }
      } else if (e.altKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [invoiceItems.length, onBack, draftOpen]);

  const handleSaveInvoice = async () => {
    if (submittingRef.current || showPrintModal || !activeCompany) return;
    if (invoiceItems.length === 0) {
      setError('Please add at least one medicine item to generate invoice.');
      return;
    }

    if (!reviewLines()) return;
    if (medicineSearch.trim()) {
      if (endRequested) return finishList();
      setError('Select the medicine or clear the search before saving.');
      openDraft();
      return;
    }
    if (!paidAmount.trim() || !Number.isFinite(numericPaid) || numericPaid < 0 || !paidRef.current?.validity.valid) {
      setError('Enter the amount received, including 0 for an unpaid bill.');
      paidRef.current?.focus();
      return;
    }
    // Negative stock is allowed (Tally Prime / Marg ERP style) for fast retail checkout
    try {
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);

      const cleanGstin = customerGstin ? customerGstin.trim().toUpperCase() : (selectedCustomer?.gstin ? selectedCustomer.gstin.trim().toUpperCase() : null);

      const combinedNotes = [
        notes.trim() || null,
        buyerDlNo.trim() ? `[BUYER DL: ${buyerDlNo.trim().toUpperCase()}]` : null,
        saleType === 'B2B' ? '[B2B TAX INVOICE]' : null
      ].filter(Boolean).join(' | ') || null;

      // Auto-match party if user typed the name directly without clicking dropdown
      let finalPartyId = selectedCustomer?.id || null;
      if (!finalPartyId && customerName.trim()) {
        const matched = (customers || []).find(c => c.name.trim().toLowerCase() === customerName.trim().toLowerCase());
        if (matched) {
          finalPartyId = matched.id;
        }
      }
      // Bug 6: Fallback to the generic cash party so partyId is never null
      if (!finalPartyId) {
        const cashParty = (customers || []).find(c => c.isCash);
        if (cashParty) finalPartyId = cashParty.id;
      }

      const finalCustomerName = (selectedCustomer && !selectedCustomer.isCash)
        ? selectedCustomer.name
        : (
            // Prefer the entered patient name for cash sales
            patientName.trim()
            // Fallback to a real customer name (not the generic placeholder)
            || (customerName.trim() && customerName.trim() !== 'Cash Customer'
                ? customerName.trim()
                : 'Cash Customer')
        );
    // Ensure the customer name saved reflects the entered patient name for cash sales

      const payload = {
        partyId: finalPartyId,
        customerName: finalCustomerName,
        customerPhone: customerPhone.trim() || null,
        customerAddress: (customerName.trim() && customerName.trim() !== 'Cash Customer' ? '' : patientAddress.trim()) || null,
        customerGstin: cleanGstin,
        doctorName: doctorName.trim() || null,
        doctorRegNo: doctorRegNo.trim() || null,
        patientName: patientName.trim() || finalCustomerName,
        patientAddress: patientAddress.trim() || null,
        invoiceNumber: nextInvoiceNo,
        invoiceDate: invoiceDate === getLocalDateString() ? new Date().toISOString() : invoiceDate,
        paymentMode,
        paidAmount: numericPaid,
        billDiscountPct,
        isInterState,
        roundOff,
        notes: combinedNotes,
        items: invoiceItems.map(i => ({
          itemId: i.itemId,
          batchId: i.batchId,
          batchNumber: i.batchNumber,
          pack: i.pack,
          strips: i.strips,
          looseQty: i.looseQty,
          quantity: i.quantity,
          freeQuantity: i.freeQuantity,
          unitPrice: i.unitPrice,
          mrp: i.mrp,
          discountPercent: i.discountPercent,
          gstRate: i.gstRate
        }))
      };

      let invoiceId = editingInvoiceId;

      if (editingInvoiceId) {
        // CRITICAL FIX: Never reuse the same idempotency key for edits.
        // A fixed key like `pos-edit-${id}` causes the middleware to cache the FIRST
        // edit response and replay it on every subsequent edit, making all changes revert.
        // Each edit attempt must get a unique key so it always reaches the backend.
        await api.put<{ invoice: any }>(`/api/invoices/${editingInvoiceId}`, payload, {
          companyId: activeCompany.id,
          idempotencyKey: `pos-edit-${editingInvoiceId}-${Date.now()}`
        });
      } else {
        const res = await api.post<{ invoice: any }>('/api/invoices', payload, {
          companyId: activeCompany.id,
          idempotencyKey: posIdempotencyKeyRef.current
        });
        invoiceId = res.invoice.id;
      }

      const detailsRes = await api.get<{ invoice: any }>(`/api/invoices/${invoiceId}`, {
        companyId: activeCompany.id
      });

      setCreatedInvoice(detailsRes.invoice);
      setNextInvoiceNo(detailsRes.invoice.invoiceNumber);
      setShowPrintModal(true);

      // Rotate idempotency key so the NEXT new bill gets a fresh key
      posIdempotencyKeyRef.current = `pos-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;

      if (onInvoiceCreated) {
        onInvoiceCreated();
      }
    } catch (err: any) {
      console.error('Invoice creation/update error:', err);
      const errMsg = err.response?.data?.error || err.message || 'Failed to complete sale transaction';
      setError(errMsg);
      // Auto-recover if invoice number already exists
      if (errMsg.includes('already exists') && !editingInvoiceId) {
        api.get<{ invoiceNumber: string }>('/api/invoices/next-number', { companyId: activeCompany?.id })
          .then(res => {
            if (res.invoiceNumber) setNextInvoiceNo(res.invoiceNumber);
          })
          .catch(() => {});
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };
  handleSaveInvoiceRef.current = handleSaveInvoice;

  const formatDateLabel = (d?: string | null) => {
    if (!d) return '—';
    try {
      const dt = new Date(d);
      return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
    } catch {
      return '—';
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const activeRow = invoiceItems && invoiceItems.length > 0 ? (invoiceItems[activeRowIndex] || invoiceItems[0]) : null;
  const activeMedicine = items && activeRow ? items.find(i => i.id === activeRow?.itemId) : null;

  return (
    <div style={{ padding: '1.2rem', maxWidth: '1440px', margin: '0 auto' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.8rem' }}>
        <div>
          <button
            onClick={onBack}
            className="btn btn-secondary"
            title="Return to Sales Invoices list [Alt+S]"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.4rem', fontSize: '0.8rem' }}
          >
            ← Back to Sales List <span style={{ opacity: 0.65, fontSize: '0.72rem' }}>[Alt+S]</span>
          </button>
          <h1 style={{ fontSize: '1.5rem', fontWeight: '800', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <ShoppingCart style={{ color: 'var(--brand-teal)' }} />
            {editingInvoiceId ? `EDIT SALE INVOICE #${nextInvoiceNo}` : 'SALE ENTRY / POS BILLING TERMINAL'}
          </h1>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            <strong>[Enter]</strong> Next / Select • <strong>[Backspace]</strong> Previous when empty • <strong>[↑/↓]</strong> Party / Meds • <strong>[F3]</strong> Next medicine • <strong>END</strong> Payment • <strong>[F1]</strong> Doctor • <strong>[F2/Ctrl+Enter]</strong> Save • <strong>[Alt+S]</strong> Sales
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
          {/* Editable Bill Number with Auto-Adjust / Refresh */}
          <div style={{
            padding: '0.35rem 0.75rem',
            background: 'var(--card-bg)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            textAlign: 'left'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.15rem' }}>
              <span style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                Bill No.
              </span>
              {!editingInvoiceId && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.get<{ invoiceNumber: string }>('/api/invoices/next-number', { companyId: activeCompany?.id });
                      if (res.invoiceNumber) setNextInvoiceNo(res.invoiceNumber);
                    } catch (e) {
                      console.error('Failed to refresh bill no:', e);
                    }
                  }}
                  title="Auto-fetch next available unused bill number"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--brand-teal)',
                    cursor: 'pointer',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.2rem',
                    padding: 0
                  }}
                >
                  <RefreshCw size={10} /> Auto
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <input
                type="text"
                value={nextInvoiceNo}
                onChange={e => setNextInvoiceNo(e.target.value.toUpperCase())}
                placeholder="INV-2026-0001"
                style={{
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1px dashed var(--brand-teal)',
                  color: 'var(--brand-teal)',
                  fontWeight: '800',
                  fontSize: '0.95rem',
                  outline: 'none',
                  width: '135px',
                  padding: '0 0 1px 0'
                }}
                title="Click to manually edit or change invoice number"
              />
              <Edit3 size={11} color="var(--brand-teal)" style={{ opacity: 0.6 }} />
            </div>
          </div>
          <div style={{ padding: '0.4rem 0.8rem', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', textAlign: 'right' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Date</div>
            <input
              type="date"
              value={invoiceDate}
              onChange={e => setInvoiceDate(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', fontWeight: '700', outline: 'none', fontSize: '0.85rem' }}
            />
          </div>
          <button
            onClick={handleSaveInvoice}
            disabled={submitting || invoiceItems.length === 0}
            style={{
              padding: '0.65rem 1.4rem',
              background: invoiceItems.length === 0 ? '#94a3b8' : '#0f766e',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: '700',
              fontSize: '0.95rem',
              cursor: (submitting || invoiceItems.length === 0) ? 'not-allowed' : 'pointer',
              opacity: (submitting || invoiceItems.length === 0) ? 0.7 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              boxShadow: invoiceItems.length > 0 ? '0 4px 12px rgba(15, 118, 110, 0.35)' : 'none'
            }}
          >
            <Receipt size={16} />
            {submitting ? 'Saving...' : editingInvoiceId ? `Update Invoice (₹${grandTotal.toFixed(0)})` : `Complete Sale (₹${grandTotal.toFixed(0)})`}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid var(--accent-red)', padding: '0.7rem 1.2rem', borderRadius: '8px', color: 'var(--accent-red)', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>⚠️ {error}</span>
          <button onClick={() => setError(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {/* Unified Account / Ledger & Billing Header (Marg ERP / Tally Prime Architecture) */}
      <div style={{
        background: 'var(--card-bg, #ffffff)',
        border: isB2B ? '1.5px solid #2563eb' : '1px solid var(--border-color, #e2e8f0)',
        borderRadius: '10px',
        padding: '0.85rem 1rem',
        marginBottom: '1rem',
        boxShadow: isB2B ? '0 2px 8px rgba(37,99,235,0.08)' : '0 1px 3px rgba(0,0,0,0.03)'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(230px, 1.4fr) minmax(180px, 1.2fr) minmax(210px, 1.3fr) minmax(170px, 1.1fr) minmax(110px, 0.7fr)',
          gap: '0.75rem',
          alignItems: 'start'
        }}>
          {/* 1. Account / Ledger [F2] (Handles all Cash Sales & Account/Credit Sales) */}
          <div style={{ position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: '800', color: isB2B ? '#1d4ed8' : '#0f766e' }}>
                ACCOUNT / PARTY [F2] * :
              </label>
              {isB2B ? (
                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '1px 6px', borderRadius: '4px' }}>
                  🏢 B2B TAX INVOICE
                </span>
              ) : (
                <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#0f766e', background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '1px 6px', borderRadius: '4px' }}>
                  🛒 RETAIL / CASH SALE
                </span>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <input
                ref={patientInputRef}
                type="text"
                placeholder="Search Account / Party or 'Cash Customer'..."
                value={customerName}
                onChange={e => {
                  const val = e.target.value;
                  accountEdited.current = true;
                  setAccountIndex(-1);
                  setCustomerName(val);
                  if (selectedCustomer && selectedCustomer.name !== val && !selectedCustomer.isCash) {
                    setSelectedCustomer(null);
                  }
                  setShowCustomerDropdown(true);
                }}
                autoFocus={!editingInvoiceId}
                onFocus={e => {
                  e.currentTarget.select();
                  setAccountIndex(-1);
                  setShowCustomerDropdown(true);
                }}
                onKeyDown={navigateSale}
                onBlur={() => {
                  setShowCustomerDropdown(false);
                  if (choosingAccount.current) return;
                  const typed = customerName.trim();
                  if (typed === selectedCustomer?.name) return;
                  const match = customers.find(c => c.name.trim().toLowerCase() === typed.toLowerCase());
                  if (match && !match.isCash) fillParty(match);
                  else {
                    const cash = customers.find(c => c.isCash) || null;
                    setSelectedCustomer(cash);
                    setCustomerName(cash?.name || 'Cash Customer');
                    if (typed && typed !== 'Cash Customer' && !match) setPatientName(prev => prev.trim() ? prev : typed);
                  }
                }}
                style={{
                  width: '100%',
                  padding: '0.55rem 2rem 0.55rem 0.75rem',
                  background: 'var(--bg-secondary)',
                  border: isB2B ? '1.5px solid #93c5fd' : (selectedCustomer ? '1.5px solid #0f766e' : '1px solid var(--border-color)'),
                  borderRadius: '6px',
                  color: 'var(--text-primary)',
                  fontWeight: '700',
                  fontSize: '0.88rem'
                }}
              />
              {customerName && customerName !== 'Cash Customer' && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setCustomerName('Cash Customer');
                    setPatientName('');
                    setCustomerGstin('');
                    setBuyerDlNo('');
                    setCustomerPhone('');
                    setPatientAddress('');
                  }}
                  style={{
                    position: 'absolute',
                    right: '8px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: '#94a3b8',
                    cursor: 'pointer',
                    fontSize: '14px',
                    fontWeight: 700
                  }}
                  title="Reset to Cash Customer"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Linked Ledger Info Pill */}
            {selectedCustomer && !selectedCustomer.isCash && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '5px',
                padding: '3px 8px',
                background: isB2B ? '#eff6ff' : '#f0fdf4',
                border: isB2B ? '1px solid #bfdbfe' : '1px solid #bbf7d0',
                borderRadius: '4px',
                fontSize: '0.72rem',
                color: isB2B ? '#1e40af' : '#166534',
                flexWrap: 'wrap'
              }}>
                <span style={{ fontWeight: 800 }}>✓ {selectedCustomer.name}</span>
                {selectedCustomer.station && <span>📍 {selectedCustomer.station}</span>}
                {selectedCustomer.gstin && <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>GSTIN: {selectedCustomer.gstin}</span>}
                <span style={{
                  marginLeft: 'auto',
                  fontWeight: 800,
                  color: selectedCustomer.outstandingBalance > 0 ? '#dc2626' : '#15803d'
                }}>
                  Bal: ₹{selectedCustomer.outstandingBalance ? selectedCustomer.outstandingBalance.toFixed(2) : '0.00'}
                </span>
              </div>
            )}

            {/* Account / Ledger Master Dropdown */}
            {showCustomerDropdown && (
              <div
                ref={accountList}
                onMouseDown={e => e.preventDefault()}
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  zIndex: 60,
                  background: 'var(--card-bg, #ffffff)',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: '8px',
                  boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
                  maxHeight: '260px',
                  overflowY: 'auto',
                  marginTop: '4px'
                }}
              >
                <div style={{
                  padding: '6px 10px',
                  background: '#f8fafc',
                  borderBottom: '1px solid #e2e8f0',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  color: '#475569',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <span>📒 SELECT ACCOUNT / LEDGER</span>
                  <span style={{ color: '#0f766e', cursor: 'pointer' }} onClick={() => setShowCustomerDropdown(false)}>Close ✕</span>
                </div>

                {/* Cash Option Always Available at Top */}
                <div
                  data-party-index={0}
                  onClick={() => {
                    chooseAccount(null);
                    setShowCustomerDropdown(false);
                  }}
                  style={{
                    padding: '0.55rem 0.8rem',
                    cursor: 'pointer',
                    borderBottom: '1px solid #e2e8f0',
                    fontSize: '0.82rem',
                    outline: accountIndex === 0 ? '2px solid #0284c7' : undefined,
                    background: customerName === 'Cash Customer' ? '#f0fdf4' : 'transparent',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#f1f5f9')}
                  onMouseLeave={e => (e.currentTarget.style.background = customerName === 'Cash Customer' ? '#f0fdf4' : 'transparent')}
                >
                  <div>
                    <span style={{ fontWeight: 800, color: '#0f766e' }}>💵 Cash Customer</span>
                    <span style={{ fontSize: '0.7rem', color: '#64748b', marginLeft: '6px' }}>(Walk-in Retail Cash Sale)</span>
                  </div>
                  <span style={{ fontSize: '0.68rem', fontWeight: 700, background: '#dcfce7', color: '#166534', padding: '1px 6px', borderRadius: '4px' }}>
                    CASH SALE
                  </span>
                </div>

                {/* Filtered Master Ledgers */}
                {accountMatches.map((c, index) => (
                    <div
                      key={c.id}
                      data-party-index={index + 1}
                      onClick={() => {
                        chooseAccount(c);
                        setShowCustomerDropdown(false);
                      }}
                      style={{
                        padding: '0.55rem 0.8rem',
                        cursor: 'pointer',
                        borderBottom: '1px solid var(--border-color, #f1f5f9)',
                        fontSize: '0.82rem',
                        outline: accountIndex === index + 1 ? '2px solid #0284c7' : undefined,
                        transition: 'background 0.15s ease'
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-secondary, #f1f5f9)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <div style={{ fontWeight: '700', color: 'var(--text-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>{c.name}</span>
                          <span style={{
                            fontSize: '0.65rem',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            padding: '1px 5px',
                            borderRadius: '3px',
                            backgroundColor: c.gstin ? '#dbeafe' : '#f1f5f9',
                            color: c.gstin ? '#1e40af' : '#475569'
                          }}>
                            {c.gstin ? 'B2B GST' : c.type}
                          </span>
                        </div>
                        <span style={{
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          color: c.outstandingBalance > 0 ? '#dc2626' : '#15803d'
                        }}>
                          {c.outstandingBalance > 0 ? `Due: ₹${c.outstandingBalance.toFixed(2)}` : 'Nil'}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary, #64748b)', display: 'flex', gap: '10px', marginTop: '2px', alignItems: 'center' }}>
                        {c.station && <span>📍 {c.station}</span>}
                        {c.phone && <span>📞 {c.phone}</span>}
                        {c.gstin && <span style={{ color: '#0f766e', fontFamily: 'monospace', fontWeight: 600 }}>GSTIN: {c.gstin}</span>}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* 2. Customer / Patient Name */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#0f766e' }}>
                CUSTOMER NAME :
              </label>
              <span style={{ fontSize: '0.65rem', color: '#64748b' }}>
                {isB2B ? 'Buyer / Contact' : 'Walk-in Patient'}
              </span>
            </div>
            <input
              type="text"
              placeholder={isB2B ? "Buyer / Contact Person" : "Customer / Patient Name..."}
              ref={nameRef} onKeyDown={navigateSale} value={patientName}
              onChange={e => setPatientName(e.target.value)}
              style={{
                width: '100%',
                padding: '0.55rem 0.75rem',
                background: 'var(--bg-secondary)',
                border: patientName ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                borderRadius: '6px',
                color: 'var(--text-primary)',
                fontWeight: '700',
                fontSize: '0.88rem'
              }}
            />
          </div>

          {/* 2. Patient / Mobile / Address */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
              MOBILE / ADDRESS :
            </label>
            <div style={{ display: 'flex', gap: '0.35rem' }}>
              <input
                type="text"
                placeholder="Mobile"
                ref={mobileRef} onKeyDown={navigateSale} value={customerPhone}
                onChange={e => setCustomerPhone(e.target.value)}
                style={{ width: '105px', padding: '0.55rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)' }}
              />
              <input
                type="text"
                placeholder={isB2B ? "Firm Billing Address" : "Patient Address"}
                ref={addressRef} onKeyDown={navigateSale} value={patientAddress}
                onChange={e => setPatientAddress(e.target.value)}
                style={{ flex: 1, minWidth: '90px', padding: '0.55rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          {/* 3. Doctor [F1] */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#0284c7', marginBottom: '0.3rem' }}>
              DOCTOR [F1] :
            </label>
            <input
              ref={doctorInputRef}
              type="text"
              placeholder="Dr. Name (Prescribing Doctor)"
              onKeyDown={navigateSale} value={doctorName}
              onChange={e => setDoctorName(e.target.value)}
              style={{ width: '100%', padding: '0.55rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', fontWeight: '600' }}
            />
          </div>

          {/* 4. Reg. No. */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
              REG. NO. :
            </label>
            <input
              type="text"
              placeholder="MCI Reg No."
              ref={registrationRef} onKeyDown={navigateSale} value={doctorRegNo}
              onChange={e => setDoctorRegNo(e.target.value.toUpperCase())}
              style={{ width: '100%', padding: '0.55rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)' }}
            />
          </div>
        </div>
      </div>

      {/* Main Medicine Search & Bill Grid (Photo 3 Middle Table) */}
      <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', overflow: 'visible', position: 'relative', marginBottom: '1rem' }}>
        
        {/* Bill Options & Tax Mode Bar */}
        <div style={{
          padding: '0.65rem 1rem',
          borderBottom: '1px solid var(--border-color)',
          background: 'var(--bg-secondary)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.8rem'
        }}>
          {/* Tax Mode Switcher */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-secondary)', letterSpacing: '0.04em' }}>
              BILL TAX TYPE :
            </span>
            <div style={{ display: 'inline-flex', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '2px' }}>
              <button
                type="button"
                onClick={() => handleToggleGstBill(true)}
                style={{
                  padding: '0.35rem 0.8rem',
                  borderRadius: '5px',
                  border: 'none',
                  background: isGstBill ? '#0f766e' : 'transparent',
                  color: isGstBill ? '#ffffff' : 'var(--text-secondary)',
                  fontWeight: isGstBill ? '700' : '600',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>🧾</span> Tax Invoice (GST)
              </button>
              <button
                type="button"
                onClick={() => handleToggleGstBill(false)}
                style={{
                  padding: '0.35rem 0.8rem',
                  borderRadius: '5px',
                  border: 'none',
                  background: !isGstBill ? '#0284c7' : 'transparent',
                  color: !isGstBill ? '#ffffff' : 'var(--text-secondary)',
                  fontWeight: !isGstBill ? '700' : '600',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>📄</span> Non-GST / Retail Bill (0% Tax)
              </button>
            </div>
            {!isGstBill ? (
              <span style={{ fontSize: '0.72rem', color: '#0284c7', background: 'rgba(2, 132, 199, 0.12)', border: '1px solid rgba(2, 132, 199, 0.25)', padding: '0.2rem 0.6rem', borderRadius: '4px', fontWeight: '700' }}>
                ✓ GST Optional (0% Tax Applied)
              </span>
            ) : (
              <span style={{ fontSize: '0.72rem', color: '#0f766e', background: 'rgba(15, 118, 110, 0.1)', border: '1px solid rgba(15, 118, 110, 0.2)', padding: '0.2rem 0.6rem', borderRadius: '4px', fontWeight: '700' }}>
                ✓ GST Active (Editable per item)
              </span>
            )}
          </div>

          {/* Inter-state & Bill Discount */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
            {isGstBill && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: '600' }}>
                <input
                  type="checkbox"
                  checked={isInterState}
                  onChange={e => setIsInterState(e.target.checked)}
                  style={{ cursor: 'pointer', accentColor: '#0f766e' }}
                />
                <span>Inter-State (IGST)</span>
              </label>
            )}

            {/* Auto-Discount Badge — Neuro Harmony Clinic policy: 10% on bills > ₹500 */}
            {autoDiscountEligible && billDiscountPct === 10 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: '#15803d', background: '#dcfce7', border: '1px solid #86efac', padding: '0.25rem 0.6rem', borderRadius: '6px', fontWeight: '700' }}>
                <span>🎁 10% Discount Applied (Bill &gt; ₹500)</span>
                <span style={{ fontSize: '0.72rem', color: '#166534', fontWeight: '800' }}>(-₹{billDiscountAmt.toFixed(2)})</span>
              </div>
            ) : !autoDiscountEligible && grossTaxable > 0 ? (
              <div style={{ fontSize: '0.74rem', color: '#475569', background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '0.2rem 0.5rem', borderRadius: '5px' }}>
                💡 Add <strong style={{ color: '#0f766e' }}>₹{(500 - grossTaxable + 0.01).toFixed(2)}</strong> more for <strong>10% Discount</strong>
              </div>
            ) : null}

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem' }}>
              <span style={{ color: 'var(--text-secondary)', fontWeight: '600' }}>Bill Disc:</span>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={billDiscountPct === 0 ? '' : billDiscountPct}
                onFocus={e => e.target.select()}
                onClick={e => (e.target as HTMLInputElement).select()}
                onChange={e => {
                  setManualDiscountOverride(true);
                  setBillDiscountPct(Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)));
                }}
                style={{
                  width: '52px',
                  padding: '0.3rem 0.4rem',
                  background: 'var(--card-bg)',
                  border: autoDiscountEligible && billDiscountPct === 10 ? '1.5px solid #10b981' : '1px solid var(--border-color)',
                  borderRadius: '5px',
                  color: 'var(--text-primary)',
                  textAlign: 'center',
                  fontWeight: '700',
                  fontSize: '0.82rem'
                }}
              />
              <span style={{ color: 'var(--text-muted)' }}>%</span>
              {autoDiscountEligible && billDiscountPct === 10 && (
                <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#16a34a', background: '#dcfce7', padding: '1px 5px', borderRadius: '3px' }}>
                  10% Auto-Discount (Neuro Harmony)
                </span>
              )}
              {manualDiscountOverride && (
                <button
                  type="button"
                  onClick={() => {
                    setManualDiscountOverride(false);
                    if (autoDiscountEligible) setBillDiscountPct(10);
                    else setBillDiscountPct(0);
                  }}
                  title={autoDiscountEligible ? "Reset to automatic 10% discount for bills > ₹500" : "Reset discount to 0%"}
                  style={{ background: 'none', border: 'none', color: '#0284c7', fontSize: '0.72rem', cursor: 'pointer', textDecoration: 'underline', padding: '0 2px' }}
                >
                  ↺ Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sale Entry Grid (Responsive & Horizontal Scroll Protected) */}
        <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <table style={{ width: '100%', minWidth: '1060px', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                <th style={{ padding: '0.75rem 0.6rem', width: '38px', minWidth: '38px', textAlign: 'center' }}>#</th>
                <th style={{ padding: '0.75rem 0.8rem', minWidth: '200px' }}>PRODUCT</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '85px', minWidth: '85px', textAlign: 'center' }}>PACK</th>
                <th style={{ padding: '0.75rem 0.8rem', width: '180px', minWidth: '170px' }}>BATCH</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '85px', minWidth: '80px', textAlign: 'center' }} title="Full Strips / Packs">STRIPS</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '90px', minWidth: '85px', textAlign: 'center' }} title="Loose Tablets (e.g. 2 tabs or 12 tabs)">LOOSE TABS</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '115px', minWidth: '105px', textAlign: 'right' }}>M.R.P./S</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '75px', minWidth: '70px', textAlign: 'center' }}>DIS%</th>
                <th style={{ padding: '0.75rem 0.6rem', width: '80px', minWidth: '75px', textAlign: 'center' }} title="GST rate percentage (Editable per item)">GST% ✎</th>
                <th style={{ padding: '0.75rem 0.8rem', width: '130px', minWidth: '120px', textAlign: 'right' }}>AMOUNT (₹)</th>
                <th style={{ padding: '0.75rem 0.5rem', width: '35px', minWidth: '35px' }}></th>
              </tr>
            </thead>
            <tbody>
              {invoiceItems.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                    <Pill size={32} style={{ opacity: 0.3, marginBottom: '0.5rem' }} />
                    <p style={{ margin: 0, fontWeight: '500' }}>No medicines added to bill yet.</p>
                    <p style={{ fontSize: '0.8rem', marginTop: '0.2rem', color: 'var(--text-muted)' }}>Press F3 or search below to add a medicine.</p>
                  </td>
                </tr>
              ) : (
                invoiceItems.map((item, idx) => {
                  const isFocused = activeRowIndex === idx;
                  const medicine = items.find(i => i.id === item.itemId);
                  const batches = [...(medicine?.batches || [])].sort((a, b) => {
                    if (b.currentStock !== a.currentStock) {
                      return b.currentStock - a.currentStock;
                    }
                    return new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime();
                  });

                  return (
                    <tr
                      key={idx}
                      onClick={() => setActiveRowIndex(idx)}
                      style={{
                        borderBottom: '1px solid var(--border-color)',
                        background: isFocused ? 'rgba(20, 184, 166, 0.08)' : 'transparent'
                      }}
                    >
                      <td style={{ padding: '0.6rem 0.6rem', textAlign: 'center', color: 'var(--text-secondary)' }}>{idx + 1}</td>

                      {/* Product Name */}
                      <td style={{ padding: '0.6rem 0.8rem' }}>
                        <div style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{item.medicineName}</div>
                        {item.genericName && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{item.genericName}</div>
                        )}
                      </td>

                      {/* Pack */}
                      <td style={{ padding: '0.6rem 0.6rem', color: 'var(--text-secondary)', textAlign: 'center', fontWeight: '500' }}>
                        {item.pack}
                      </td>

                      {/* Batch Selection */}
                      <td style={{ padding: '0.6rem 0.7rem' }}>
                        {batches.length > 1 ? (
                          <select
                            ref={el => { batchRefs.current[idx] = el; }}
                            aria-label={`Batch ${idx + 1}`}
                            value={item.batchId}
                            onKeyDown={e => {
                              if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                if (item.batchId) stripsInputRefs.current[idx]?.focus();
                              } else if (e.key === 'Backspace' && !item.batchId && !item.quantity) {
                                e.preventDefault();
                                if (e.repeat) return;
                                backFromLine(idx);
                              }
                            }}
                            onChange={e => {
                              const b = batches.find(x => x.id === e.target.value);
                              if (b) {
                                const bFactor = b.conversionFactor || medicine?.conversionFactor || 1;
                                updateLineItem(idx, {
                                  batchId: b.id,
                                  batchNumber: b.batchNumber,
                                  expiryDate: b.expiryDate,
                                  currentStock: b.currentStock,
                                  conversionFactor: bFactor,
                                  pack: bFactor > 1 ? `${bFactor} ${medicine?.unit || 'TAB'}` : (medicine?.unit || item.pack),
                                  mrp: Number(b.mrp),
                                  unitPrice: Number(b.mrp) || Number(b.pts) || 0
                                });
                              }
                            }}
                            title="Choose the batch being sold."
                            style={{
                              width: '100%',
                              boxSizing: 'border-box',
                              padding: '0.4rem 0.5rem',
                              background: 'var(--bg-secondary)',
                              border: '1.5px solid var(--brand-teal)',
                              borderRadius: '6px',
                              color: 'var(--text-primary)',
                              fontSize: '0.82rem',
                              fontWeight: '600',
                              cursor: 'pointer',
                              outline: 'none',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            <option value="" disabled>Choose batch</option>
                            {batches.map(b => {
                              const factor = b.conversionFactor || medicine?.conversionFactor || 1;
                              const strips = factor > 1 ? Math.floor(b.currentStock / factor) : b.currentStock;
                              const loose = factor > 1 ? b.currentStock % factor : 0;
                              const stockStr = factor > 1
                                ? `${strips} Str${loose > 0 ? ` + ${loose}T` : ''} (${b.currentStock} units)`
                                : `${b.currentStock} units`;

                              return (
                                <option key={b.id} value={b.id}>
                                  {b.batchNumber}{factor > 1 ? ` (1*${factor})` : ''} — Stock: {stockStr} | Exp: {formatDateLabel(b.expiryDate)}
                                </option>
                              );
                            })}
                          </select>
                        ) : (
                          <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            background: 'rgba(20, 184, 166, 0.08)',
                            color: 'var(--brand-teal)',
                            padding: '0.35rem 0.6rem',
                            borderRadius: '5px',
                            border: '1px solid rgba(20, 184, 166, 0.2)',
                            fontFamily: 'monospace',
                            fontWeight: '700',
                            fontSize: '0.85rem',
                            whiteSpace: 'nowrap'
                          }}>
                            <span>{item.batchNumber} · 1×{item.conversionFactor}</span>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '500' }}>
                              ({item.currentStock ?? medicine?.batches?.[0]?.currentStock ?? 0} {(item.conversionFactor || medicine?.conversionFactor || 1) > 1 ? `(${Math.floor((item.currentStock || 0) / (item.conversionFactor || medicine?.conversionFactor || 1))} Str)` : 'units'})
                            </span>
                          </div>
                        )}
                      </td>

                      {/* STRI (Full Strips) */}
                      <td style={{ padding: '0.6rem 0.5rem' }}>
                        <input
                          ref={el => { stripsInputRefs.current[idx] = el; }}
                          type="number"
                          min="0"
                          aria-label={`Strips ${idx + 1}`}
                          value={item.strips === 0 ? '' : item.strips}
                          onFocus={e => e.target.select()}
                          onClick={e => (e.target as HTMLInputElement).select()}
                          onChange={e => {
                            const val = e.target.value;
                            if (/^\d*$/.test(val)) updateLineItem(idx, { strips: Number(val) });
                          }}
                          onKeyDown={e => quantityKey(e, idx, false)}
                          style={{ width: '100%', boxSizing: 'border-box', padding: '0.4rem 0.3rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', textAlign: 'center', fontWeight: '700' }}
                        />
                      </td>

                      {/* LOOSE TABS (Loose Units) */}
                      <td style={{ padding: '0.6rem 0.5rem' }}>
                        <input
                          type="number"
                          min="0"
                          ref={el => { looseRefs.current[idx] = el; }}
                          aria-label={`Loose tablets ${idx + 1}`}
                          title="Loose Tablets (e.g. 2 tabs)"
                          value={item.looseQty === 0 ? '' : item.looseQty}
                          onFocus={e => e.target.select()}
                          onClick={e => (e.target as HTMLInputElement).select()}
                          onChange={e => {
                            const val = e.target.value;
                            if (/^\d*$/.test(val)) updateLineItem(idx, { looseQty: Number(val) });
                          }}
                          onKeyDown={e => quantityKey(e, idx, true)}
                          style={{ width: '100%', boxSizing: 'border-box', padding: '0.4rem 0.3rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', textAlign: 'center', fontWeight: '700' }}
                        />
                      </td>

                      {/* MRP / Strip Price */}
                      <td style={{ padding: '0.6rem 0.5rem' }}>
                        <input
                          type="number"
                          step="0.01"
                          value={item.unitPrice === 0 ? '' : item.unitPrice}
                          onFocus={e => e.target.select()}
                          onClick={e => (e.target as HTMLInputElement).select()}
                          onChange={e => {
                            const val = e.target.value;
                            updateLineItem(idx, { unitPrice: val === '' ? 0 : Math.max(0, parseFloat(val) || 0) });
                          }}
                          style={{ width: '100%', boxSizing: 'border-box', padding: '0.45rem 0.65rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', textAlign: 'right', fontWeight: '700', fontVariantNumeric: 'tabular-nums' }}
                        />
                      </td>

                      {/* Discount % */}
                      <td style={{ padding: '0.6rem 0.5rem' }}>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={item.discountPercent === 0 ? '' : item.discountPercent}
                          onFocus={e => e.target.select()}
                          onClick={e => (e.target as HTMLInputElement).select()}
                          onChange={e => {
                            const val = e.target.value;
                            updateLineItem(idx, { discountPercent: val === '' ? 0 : Math.min(100, Math.max(0, parseFloat(val) || 0)) });
                          }}
                          style={{ width: '100%', boxSizing: 'border-box', padding: '0.4rem 0.3rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', textAlign: 'center' }}
                        />
                      </td>

                      {/* GST % (Directly Editable per row) */}
                      <td style={{ padding: '0.6rem 0.4rem', textAlign: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={item.gstRate === 0 ? '' : item.gstRate}
                            onFocus={e => e.target.select()}
                            onClick={e => (e.target as HTMLInputElement).select()}
                            onChange={e => {
                              const val = e.target.value;
                              const newGst = val === '' ? 0 : Math.max(0, parseFloat(val) || 0);
                              updateLineItem(idx, { gstRate: newGst });
                            }}
                            style={{
                              width: '56px',
                              boxSizing: 'border-box',
                              padding: '0.35rem 0.2rem',
                              background: item.gstRate === 0 ? 'rgba(148, 163, 184, 0.12)' : 'rgba(20, 184, 166, 0.1)',
                              border: item.gstRate === 0 ? '1px dashed var(--border-color)' : '1px solid var(--brand-teal)',
                              borderRadius: '5px',
                              color: item.gstRate === 0 ? 'var(--text-secondary)' : 'var(--brand-teal)',
                              fontWeight: '700',
                              textAlign: 'center',
                              fontSize: '0.85rem'
                            }}
                            title="Edit GST % for this line item (Enter 0 for Non-GST/Exempt)"
                          />
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>%</span>
                        </div>
                      </td>

                      {/* Line Amount */}
                      <td style={{ padding: '0.6rem 0.8rem', textAlign: 'right', fontWeight: '800', color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        ₹{item.totalAmount.toFixed(2)}
                      </td>

                      {/* Remove */}
                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                        <button
                          onClick={() => removeLineItem(idx)}
                          style={{ background: 'none', border: 'none', color: 'var(--accent-red)', cursor: 'pointer', padding: '0.3rem', borderRadius: '4px' }}
                          title="Remove item"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {/* Medicine Search Bar */}
        {invoiceItems.length > 0 && !draftOpen && (
          <div style={{display:'flex', gap:12, padding:'0.6rem 1rem', alignItems:'center'}}>
            <button type="button" className="btn btn-secondary" onClick={openDraft}>+ Next medicine (F3)</button>
            <button type="button" className="btn btn-secondary" onClick={finishList}>End of list · Paid</button>
          </div>
        )}
        <div style={{ display:draftOpen || !invoiceItems.length ? 'flex' : 'none', alignItems:'center', gap:12, padding: '0.8rem 1rem', borderBottom: '1px solid var(--border-color)', position: 'relative', background: 'var(--bg-secondary)' }}>
          <strong style={{ color:'#0f766e' }}>{invoiceItems.length + 1}</strong>
          <div style={{ flex:1, position: 'relative', display: 'flex', alignItems: 'center' }}>
            <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#0f766e', display: 'flex', alignItems: 'center', pointerEvents: 'none', zIndex: 2 }}>
              <Search size={16} />
            </span>
            <input
              ref={medicineInputRef}
              type="text"
              placeholder={invoiceItems.length ? 'Next medicine or type END for payment' : 'Search by brand name, generic name, or barcode... [F3]'}
              value={medicineSearch}
              onChange={e => {
                setMedicineSearch(e.target.value);
                setSelectedMedIndex(0);
                setShowMedicineDropdown(true);
              }}
              onKeyDown={e => {
                if (e.key === 'Backspace') {
                  if (medicineSearch || !invoiceItems.length || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return navigateSale(e);
                  e.preventDefault();
                  if (!e.repeat) {
                    setDraftOpen(false);
                    looseRefs.current[invoiceItems.length - 1]?.focus();
                  }
                  return;
                }
                if (e.ctrlKey || e.metaKey || e.nativeEvent.isComposing || (e.repeat && e.key === 'Enter')) return;
                if (e.key === 'Enter' && endRequested) {
                  e.preventDefault();
                  finishList();
                  return;
                }
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (!showMedicineDropdown) {
                    setShowMedicineDropdown(true);
                  }
                  isKeyboardNavRef.current = true;
                  if (keyboardTimerRef.current) clearTimeout(keyboardTimerRef.current);
                  keyboardTimerRef.current = setTimeout(() => {
                    isKeyboardNavRef.current = false;
                  }, 400);

                  if (filteredMedicines.length > 0) {
                    setSelectedMedIndex(prev => Math.min(filteredMedicines.length - 1, prev + 1));
                  }
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (!showMedicineDropdown) {
                    setShowMedicineDropdown(true);
                  }
                  isKeyboardNavRef.current = true;
                  if (keyboardTimerRef.current) clearTimeout(keyboardTimerRef.current);
                  keyboardTimerRef.current = setTimeout(() => {
                    isKeyboardNavRef.current = false;
                  }, 400);

                  if (filteredMedicines.length > 0) {
                    setSelectedMedIndex(prev => Math.max(0, prev - 1));
                  }
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filteredMedicines.length > 0) {
                    const target = (selectedMedIndex >= 0 && selectedMedIndex < filteredMedicines.length)
                      ? filteredMedicines[selectedMedIndex]
                      : filteredMedicines[0];
                    handleSelectItem(target);
                  }
                } else if (e.key === 'Escape') {
                  setShowMedicineDropdown(false);
                }
              }}
              onFocus={() => {
                setFinished(false);
                if ((medicineSearch || '').trim().length > 0) {
                  setShowMedicineDropdown(true);
                }
              }}
              onBlur={() => setShowMedicineDropdown(false)}
              style={{
                width: '100%',
                padding: '0.65rem 1rem 0.65rem 2.4rem',
                background: '#ffffff',
                border: '2px solid #e2e8f0',
                borderRadius: '8px',
                color: '#0f172a',
                fontWeight: '600',
                fontSize: '0.9rem',
                outline: 'none'
              }}
            />

            {showMedicineDropdown && (medicineSearch || '').trim().length > 0 && (
              <div
                ref={medicineDropdownRef}
                onMouseDown={e => e.preventDefault()}
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  background: 'var(--card-bg)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  marginTop: '4px',
                  maxHeight: '340px',
                  overflowY: 'auto',
                  zIndex: 99999,
                  boxShadow: '0 16px 40px rgba(0,0,0,0.45)'
                }}
              >
                {endRequested ? (
                  <button type="button" onClick={finishList} style={{width:'100%', padding:14, textAlign:'left', border:0, background:'#ccfbf1', color:'#115e59', fontWeight:700, cursor:'pointer'}}>
                    End of list · Enter to record payment
                  </button>
                ) : filteredMedicines.length === 0 ? (
                  <div style={{ padding: '0.9rem 1rem', color: 'var(--text-muted)', fontSize: '0.85rem', textAlign: 'center' }}>
                    No medicines matching "{medicineSearch}"
                  </div>
                ) : (
                  filteredMedicines.map((med, idx) => {
                    const isSelected = idx === selectedMedIndex;
                    const totalStock = med.totalStock ?? (med.batches || []).reduce((s, b) => s + (b.currentStock || 0), 0) ?? 0;
                    const sortedMedBatches = [...(med.batches || [])].sort((a, b) => {
                      if (b.currentStock !== a.currentStock) return b.currentStock - a.currentStock;
                      return new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime();
                    });
                    const topBatch = sortedMedBatches[0];
                    return (
                      <div
                        key={med.id}
                        data-med-index={idx}
                        onClick={() => handleSelectItem(med)}
                        onMouseMove={() => {
                          if (!isKeyboardNavRef.current && selectedMedIndex !== idx) {
                            setSelectedMedIndex(idx);
                          }
                        }}
                        style={{
                          padding: '0.7rem 1rem',
                          borderBottom: '1px solid var(--border-color)',
                          cursor: 'pointer',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          background: isSelected ? 'rgba(20, 184, 166, 0.15)' : 'transparent',
                          borderLeft: isSelected ? '4px solid var(--brand-teal)' : '4px solid transparent',
                          transition: 'background 0.1s ease'
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0, paddingRight: '0.8rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontWeight: '700', color: isSelected ? 'var(--brand-teal)' : 'var(--text-primary)' }}>
                              {med.name}
                            </span>
                            {isSelected && (
                              <span style={{
                                background: 'var(--brand-teal)',
                                color: '#ffffff',
                                fontSize: '0.68rem',
                                padding: '1px 6px',
                                borderRadius: '4px',
                                fontWeight: '700'
                              }}>
                                ↵ Press Enter
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                            {med.genericName ? `${med.genericName} • ` : ''}Pack: {[...new Set(med.batches?.map(b => b.conversionFactor || med.conversionFactor))].map(n => '1×' + n).join(', ') || '1×' + med.conversionFactor} {med.gstRate !== undefined ? `• GST: ${med.gstRate}%` : ''}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div style={{ fontWeight: '800', color: totalStock > 0 ? 'var(--brand-teal)' : (totalStock < 0 ? 'var(--accent-red)' : 'var(--text-muted)') }}>
                            {totalStock > 0 ? `${totalStock} in stock` : (totalStock < 0 ? `${totalStock} units (Negative)` : '0 in stock')}
                          </div>
                          {topBatch && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                              MRP: ₹{Number(topBatch.mrp || 0).toFixed(2)} | Exp: {formatDateLabel(topBatch.expiryDate)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Split Bottom Multi-Pane HUD (Responsive) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.2rem', alignItems: 'stretch' }}>
        
        {/* Left HUD: Active Selected Line Item Details */}
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.2rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--brand-teal)', textTransform: 'uppercase', marginBottom: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <Layers size={14} /> ACTIVE ROW HUD (ROW #{activeRowIndex + 1})
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '0.8rem', fontSize: '0.85rem' }}>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Item : </span>
                <strong style={{ color: 'var(--text-primary)' }}>{activeRow?.medicineName || '—'}</strong>
                {activeRow?.genericName && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{activeRow.genericName}</div>}
              </div>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Batch : </span>
                <strong style={{ fontFamily: 'monospace' }}>{activeRow?.batchNumber || '—'}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Expiry : </span>
                <strong>{activeRow ? formatDateLabel(activeRow.expiryDate) : '—'}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Live Stock : </span>
                <strong style={{ color: (activeRow?.currentStock ?? 0) < 0 ? 'var(--accent-red)' : '#10b981' }}>
                  {activeRow?.currentStock ?? 0} units {(activeRow?.currentStock ?? 0) < 0 ? '(Negative)' : ''}
                </strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>M.R.P. : </span>
                <strong>₹{Number(activeRow?.mrp || 0).toFixed(2)}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Line GST : </span>
                <strong style={{ color: (activeRow?.gstRate || 0) > 0 ? 'var(--brand-teal)' : 'var(--text-muted)' }}>
                  {activeRow?.gstRate ?? 0}% {activeRow?.gstRate === 0 ? '(Non-GST)' : ''}
                </strong>
              </div>
            </div>
          </div>

          <div style={{ marginTop: '1rem', paddingTop: '0.8rem', borderTop: '1px dashed var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
            <span style={{ color: 'var(--text-muted)' }}>Payment Mode:</span>
            <div style={{ display: 'flex', gap: '0.3rem' }}>
              {(['CASH', 'UPI', 'CARD', 'CREDIT'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setPaymentMode(mode);
                    setPaidAmount('');
                  }}
                  style={{
                    padding: '0.3rem 0.6rem',
                    borderRadius: '4px',
                    border: paymentMode === mode ? '1px solid var(--brand-teal)' : '1px solid var(--border-color)',
                    background: paymentMode === mode ? 'rgba(20, 184, 166, 0.15)' : 'var(--bg-secondary)',
                    color: paymentMode === mode ? 'var(--brand-teal)' : 'var(--text-primary)',
                    fontWeight: '700',
                    fontSize: '0.75rem',
                    cursor: 'pointer'
                  }}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right HUD: Financial Summary & Actions (Photo 3 Right Pane) */}
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.2rem' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '0.8rem' }}>
            VALUE OF GOODS & TAXES
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', fontSize: '0.85rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
              <span>VALUE OF GOODS :</span>
              <span style={{ fontWeight: '600', color: 'var(--text-primary)' }}>₹{valueOfGoods.toFixed(2)}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accent-red)' }}>
              <span>
                DISCOUNT {billDiscountPct > 0 ? `(${billDiscountPct}%${autoDiscountEligible && billDiscountPct === 10 ? ' Auto' : ''})` : ''} :
              </span>
              <span style={{ fontWeight: '700' }}>- ₹{(totalItemDiscount + billDiscountAmt).toFixed(2)}</span>
            </div>

            {(totalItemDiscount > 0 || billDiscountPct > 0) && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', fontWeight: '700', borderTop: '1px dashed var(--border-color)', paddingTop: '0.25rem', marginTop: '0.1rem' }}>
                <span>TAXABLE VALUE :</span>
                <span style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>₹{netTaxable.toFixed(2)}</span>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
              <span>{totalGstAmount > 0 ? (isInterState ? 'IGST TAX :' : 'GST (CGST+SGST) :') : 'GST (0% / NON-GST) :'}</span>
              <span style={{ fontWeight: totalGstAmount > 0 ? '700' : 'normal', color: totalGstAmount > 0 ? 'var(--brand-teal)' : 'var(--text-muted)' }}>
                ₹{totalGstAmount.toFixed(2)}
              </span>
            </div>

            {roundOff !== 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                <span>ROUND OFF :</span>
                <span>₹{roundOff > 0 ? `+${roundOff.toFixed(2)}` : roundOff.toFixed(2)}</span>
              </div>
            )}

            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              paddingTop: '0.6rem',
              marginTop: '0.3rem',
              borderTop: '2px solid var(--border-color)',
              fontSize: '1.2rem',
              fontWeight: '800',
              color: '#0f766e'
            }}>
              <span>BILL TOTAL :</span>
              <span>₹{grandTotal.toFixed(2)}</span>
            </div>
          </div>

          {/* Paid Amount & Balance / Change */}
          <div style={{ marginTop: '0.8rem', paddingTop: '0.8rem', borderTop: '1px dashed var(--border-color)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>PAID (₹) {finished && '· Enter to save'}</label>
              <input
                type="number"
                ref={paidRef}
                aria-label="Amount received"
                step="0.01"
                min="0"
                placeholder="Amount received"
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (!e.repeat) void handleSaveInvoice();
                  } else if (e.key === 'Backspace' && !paidAmount && !e.currentTarget.validity.badInput) {
                    e.preventDefault();
                    if (!e.repeat) openDraft();
                  }
                }}
                value={paidAmount}
                onFocus={e => e.target.select()}
                onChange={e => { setPaidAmount(e.target.value); setError(null); }}
                style={{ width: '100%', padding: '0.45rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', fontWeight: '700', fontSize: '0.9rem', textAlign: 'right' }}
              />
            </div>
            <div>
              {changeToReturn > 0 ? (
                <>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '700', color: '#0369a1', marginBottom: '0.2rem' }}>CHANGE TO RETURN (₹)</label>
                  <div style={{ padding: '0.45rem', background: '#e0f2fe', border: '1.5px solid #38bdf8', borderRadius: '6px', fontWeight: '900', fontSize: '1rem', textAlign: 'right', color: '#0369a1' }}>
                    ₹{changeToReturn.toFixed(2)}
                  </div>
                </>
              ) : (
                <>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>BALANCE DUE (₹)</label>
                  <div style={{ padding: '0.45rem', background: balanceDue > 0 ? '#fee2e2' : '#dcfce7', border: '1px solid ' + (balanceDue > 0 ? '#fca5a5' : '#86efac'), borderRadius: '6px', fontWeight: '800', fontSize: '0.9rem', textAlign: 'right', color: balanceDue > 0 ? '#dc2626' : '#16a34a' }}>
                    ₹{balanceDue.toFixed(2)}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Complete Sale Button */}
          <div style={{ marginTop: '1rem' }}>
            <button
              onClick={handleSaveInvoice}
              disabled={submitting || invoiceItems.length === 0}
              style={{
                width: '100%',
                padding: '0.85rem',
                background: invoiceItems.length === 0 ? '#94a3b8' : '#0f766e',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '800',
                fontSize: '1rem',
                cursor: (submitting || invoiceItems.length === 0) ? 'not-allowed' : 'pointer',
                opacity: (submitting || invoiceItems.length === 0) ? 0.6 : 1,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                gap: '0.5rem',
                boxShadow: invoiceItems.length > 0 ? '0 4px 16px rgba(15, 118, 110, 0.4)' : 'none',
                letterSpacing: '0.02em'
              }}
            >
              <Receipt size={18} />
              {submitting ? 'Generating Invoice...' : '⚡ COMPLETE SALE & PRINT (F2)'}
            </button>
          </div>
        </div>
      </div>

      {/* Printable Tax / Retail Invoice Modal */}
      {/* PROFESSIONAL GST TAX INVOICE MODAL & PRINT ENGINE */}
      {showPrintModal && createdInvoice && (
        <TaxInvoiceModal
          invoice={createdInvoice}
          activeCompany={activeCompany}
          onClose={() => {
            setShowPrintModal(false);
            onBack();
          }}
        />
      )}
    </div>
  );
}
