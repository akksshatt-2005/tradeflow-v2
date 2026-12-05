import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
}

/**
 * Compact ERP table pagination bar (25 records per page by default).
 */
export const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalItems,
  pageSize = 25,
  onPageChange,
  itemLabel = 'bills'
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems === 0 || totalPages <= 1) return null;

  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  // Build compact page list with ellipses when totalPages > 7
  const pages: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (safePage > 3) pages.push('ellipsis-left');
    const winStart = Math.max(2, safePage - 1);
    const winEnd = Math.min(totalPages - 1, safePage + 1);
    for (let i = winStart; i <= winEnd; i++) pages.push(i);
    if (safePage < totalPages - 2) pages.push('ellipsis-right');
    pages.push(totalPages);
  }

  const btnBase: React.CSSProperties = {
    height: '28px',
    minWidth: '28px',
    padding: '0 8px',
    borderRadius: '6px',
    border: '1px solid var(--border-color, #e2e8f0)',
    background: 'var(--card-bg, #ffffff)',
    color: 'var(--text-primary, #0f172a)',
    fontSize: '0.78rem',
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '3px'
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.6rem',
        padding: '0.65rem 1rem',
        borderTop: '1px solid var(--border-color, #e2e8f0)',
        background: 'var(--bg-secondary, #f8fafc)'
      }}
    >
      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary, #64748b)', fontWeight: 500 }}>
        Showing <strong>{startIdx}–{endIdx}</strong> of <strong>{totalItems}</strong> {itemLabel} (Page{' '}
        <strong>{safePage}</strong> of <strong>{totalPages}</strong>)
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          style={{
            ...btnBase,
            opacity: safePage <= 1 ? 0.45 : 1,
            cursor: safePage <= 1 ? 'not-allowed' : 'pointer'
          }}
        >
          <ChevronLeft size={14} /> Prev
        </button>

        {pages.map((p, i) =>
          typeof p === 'string' ? (
            <span
              key={`${p}-${i}`}
              style={{ padding: '0 4px', color: 'var(--text-secondary, #64748b)', fontSize: '0.78rem' }}
            >
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              style={{
                ...btnBase,
                background: p === safePage ? 'var(--brand-teal, #0f766e)' : 'var(--card-bg, #ffffff)',
                color: p === safePage ? '#ffffff' : 'var(--text-primary, #0f172a)',
                borderColor: p === safePage ? 'var(--brand-teal, #0f766e)' : 'var(--border-color, #e2e8f0)'
              }}
            >
              {p}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          style={{
            ...btnBase,
            opacity: safePage >= totalPages ? 0.45 : 1,
            cursor: safePage >= totalPages ? 'not-allowed' : 'pointer'
          }}
        >
          Next <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
};

export default PaginationBar;
