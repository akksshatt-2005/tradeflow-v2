import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { PaginationBar } from '../components/PaginationBar';
import { AlertTriangle, XCircle, Search } from 'lucide-react';

const pageSize = 25;
const labels = { all: 'All alerts', urgent: 'Next 30 days', near_expiry: 'Next 90 days', expired: 'Expired' };

interface ExpiringBatch {
  batchId: string;
  itemId: string;
  medicineName: string;
  genericName?: string | null;
  sku: string;
  batchNumber: string;
  expiryDate: string;
  daysRemaining: number;
  isExpired: boolean;
  currentStock: number;
  conversionFactor?: number;
  unit: string;
  mrp: number;
  ptr: number;
}

export default function Batches() {
  const { activeCompany } = useAuth();
  const [batches, setBatches] = useState<ExpiringBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<keyof typeof labels>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const companyId = activeCompany?.id;

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    setLoading(true);
    setPage(1);
    setError(null);
    setBatches([]);
    api.get<{ expiringBatches: ExpiringBatch[] }>('/api/inventory/expiring', { companyId })
      .then(res => {
        if (!Array.isArray(res.expiringBatches)) throw new Error('Invalid expiry report');
        if (!cancelled) setBatches(res.expiringBatches);
      })
      .catch(err => {
        if (!cancelled) setError(err.message || 'Failed to load batch alerts');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [companyId, revision]);

  const groups = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    const all = batches.filter(b => !query ||
      [b.medicineName, b.genericName, b.batchNumber, b.sku].some(v => v?.toLowerCase().includes(query)));
    const upcoming = all.filter(b => !b.isExpired && b.daysRemaining <= 90);
    return {
      all,
      urgent: upcoming.filter(b => b.daysRemaining <= 30),
      near_expiry: upcoming,
      expired: all.filter(b => b.isExpired)
    };
  }, [batches, search]);
  const filtered = groups[filterType];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
          Batch Inventory & Expiry Tracker
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
          In-stock batches that have expired or will expire within 90 days.
        </p>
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
        <div role="group" aria-label="Expiry window" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {(Object.keys(labels) as Array<keyof typeof labels>).map(key => (
            <button
              key={key}
              aria-pressed={filterType === key}
              onClick={() => { setFilterType(key); setPage(1); }}
              className={`btn ${filterType === key ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
            >
              {labels[key]} {!loading && !error && `(${groups[key].length})`}
            </button>
          ))}
        </div>

        <div className="search-box" style={{ maxWidth: '340px', minWidth: '240px' }}>
          <Search size={15} />
          <input
            type="search"
            aria-label="Search medicine, generic name, batch or SKU"
            placeholder="Medicine, generic, batch or SKU"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
      </div>

      {error && (
        <div role="alert" style={{
          background: '#fef2f2',
          border: '1px solid #fecaca',
          color: '#b91c1c',
          padding: '10px 14px',
          borderRadius: '6px',
          fontSize: '13px'
        }}>
          {error} <button className="btn btn-secondary" onClick={() => setRevision(n => n + 1)}>Retry</button>
        </div>
      )}

      {/* Batches Table */}
      <div style={{
        background: 'var(--surface)',
        borderRadius: '8px',
        border: '1px solid var(--border)',
        overflowX: 'auto'
      }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              <th style={{ padding: '10px 16px', fontWeight: 600 }}>MEDICINE NAME</th>
              <th style={{ padding: '10px 16px', fontWeight: 600 }}>BATCH NO</th>
              <th style={{ padding: '10px 16px', fontWeight: 600 }}>EXPIRY DATE</th>
              <th style={{ padding: '10px 16px', fontWeight: 600 }}>STATUS / COUNTDOWN</th>
              <th style={{ padding: '10px 16px', fontWeight: 600, textAlign: 'right' }}>STOCK</th>
              <th style={{ padding: '10px 16px', fontWeight: 600, textAlign: 'right' }}>STOCK VALUE (PTR)</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  Loading batch inventories...
                </td>
              </tr>
            ) : error ? null : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  {batches.length === 0 ? 'No expiry alerts for in-stock batches.' : (
                    <>
                      No batches match these filters.{' '}
                      <button className="btn btn-secondary" onClick={() => {
                        setSearch(''); setFilterType('all'); setPage(1);
                      }}>Clear filters</button>
                    </>
                  )}
                </td>
              </tr>
            ) : (
              filtered.slice((page - 1) * pageSize, page * pageSize).map((b) => {
                const exp = new Date(b.expiryDate);
                const factor = b.conversionFactor && b.conversionFactor > 0 ? b.conversionFactor : 1;
                const stockVal = Math.round(((b.currentStock / factor) * b.ptr) * 100) / 100;
                const isNeg = b.currentStock < 0;
                const absStock = Math.abs(b.currentStock);
                const sign = isNeg ? '-' : '';

                return (
                  <tr key={b.batchId} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '12px 16px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{b.medicineName}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{b.sku}</div>
                    </td>
                    <td style={{ padding: '12px 16px', fontFamily: 'monospace', fontWeight: 600 }}>
                      {b.batchNumber}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      {exp.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      {b.isExpired ? (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          background: '#fef2f2',
                          color: '#b91c1c',
                          padding: '3px 8px',
                          borderRadius: '4px',
                          fontSize: '11px',
                          fontWeight: 600
                        }}>
                          <XCircle size={12} />
                          EXPIRED ({Math.abs(b.daysRemaining)} days ago)
                        </span>
                      ) : (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          background: '#fffbeb',
                          color: '#b45309',
                          padding: '3px 8px',
                          borderRadius: '4px',
                          fontSize: '11px',
                          fontWeight: 600
                        }}>
                          <AlertTriangle size={12} />
                          Expires in {b.daysRemaining} days
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                      {factor > 1 ? (
                        <div>
                          <div style={{ fontWeight: 700, color: isNeg ? '#ef4444' : 'var(--text-main)' }}>
                            {sign}{(absStock / factor).toFixed(1).replace(/\.0$/, '')} STRIPs
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {absStock % factor === 0
                              ? `(${sign}${absStock} Tabs)`
                              : `(${sign}${Math.floor(absStock / factor)} Str + ${absStock % factor} Tab)`}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontWeight: 700, color: isNeg ? '#ef4444' : 'var(--text-main)' }}>
                            {sign}{absStock} {b.unit}s
                          </div>
                          {isNeg && <div style={{ fontSize: '11px', color: '#ef4444' }}>(Negative)</div>}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>
                      ₹{stockVal.toFixed(2)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <PaginationBar currentPage={page} pageSize={pageSize} totalItems={filtered.length}
          onPageChange={setPage} itemLabel="batches" />
      </div>
    </div>
  );
}
