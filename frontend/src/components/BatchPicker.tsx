import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';

export interface BatchOption {
  id: string;
  batchNumber: string;
  expiryDate: string;
  currentStock: number;
  conversionFactor?: number;
  mrp: number;
  ptr?: number;
  pts?: number;
}

export function expired(date: string) {
  return !date || !Number.isFinite(Date.parse(date)) ||
    date.slice(0,10) < new Date(Date.now()+330*60000).toISOString().slice(0,10);
}

type Props = {
  batches: BatchOption[];
  value: string;
  factor: number;
  label?: string;
  sale?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onPick: (batch: BatchOption) => void;
  onCancel: () => void;
  onType?: (value: string) => void;
  onFocus?: () => void;
};

export function BatchPicker({batches, value, factor, sale, inputRef, label='Batch', onPick, onCancel, onType, onFocus}: Props) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const [position,setPosition] = useState<React.CSSProperties>();
  const [query,setQuery] = useState('');
  const [cursor,setCursor] = useState(0);
  const open = !!position;
  const selected = batches.find(b=>b.id===value);
  const blocked = (b: BatchOption) => sale && expired(b.expiryDate);
  const rank = (b: BatchOption) => expired(b.expiryDate) ? 2 : b.currentStock <= 0 ? 1 : 0;
  const options = batches.filter(b=>b.batchNumber.toUpperCase().includes(query.toUpperCase()))
    .sort((a,b)=>rank(a)-rank(b) || Date.parse(a.expiryDate)-Date.parse(b.expiryDate));
  const current = options[cursor];

  function place() {
    const rect = anchor.current!.getBoundingClientRect();
    const width = Math.min(500, innerWidth-24);
    const above = innerHeight-rect.bottom < 250 && rect.top > innerHeight-rect.bottom;
    setPosition({position:'fixed', width, left:Math.max(12, Math.min(rect.left, innerWidth-width-12)),
      maxHeight:Math.min(320, (above ? rect.top : innerHeight-rect.bottom)-12),
      ...(above ? {bottom:innerHeight-rect.top+4} : {top:rect.bottom+4})});
  }
  function start() {
    setQuery('');
    setCursor(onType ? -1 : 0);
    place();
  }
  useLayoutEffect(()=>{
    if (!open) return;
    const move = (e: Event) => {
      if (e.target !== document.getElementById(id) && anchor.current) place();
    };
    window.addEventListener('resize',move);
    window.addEventListener('scroll',move,true);
    return ()=>{window.removeEventListener('resize',move);window.removeEventListener('scroll',move,true);};
  },[open,id]);
  useLayoutEffect(()=>{
    if(open) document.getElementById(id+'-'+cursor)?.scrollIntoView({block:'nearest'});
  },[cursor,open,query,id]);

  function choose(b: BatchOption) {
    if (blocked(b)) return;
    setPosition(undefined);
    onPick(b);
  }
  return <div ref={anchor}>
    <input ref={inputRef} aria-label={label} role="combobox" aria-expanded={open}
      aria-controls={id} aria-activedescendant={open && current ? id+'-'+cursor : undefined}
      data-batch-input="" placeholder={onType ? 'BATCH NO' : open ? 'Type batch number' : 'Choose batch'}
      value={onType ? value : open ? query : selected?.batchNumber ?? ''}
      onFocus={e=>{onFocus?.();start();e.currentTarget.select();}}
      onClick={()=>{if(!open) start();}}
      onBlur={()=>setPosition(undefined)}
      onChange={e=>{
        const q=e.target.value.toUpperCase();
        if(!open) place();
        setQuery(q);setCursor(onType ? -1 : 0);onType?.(q);
      }}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
        const key=e.key;
        if(key==='Backspace' && !e.currentTarget.value && !onType) {
          e.preventDefault();e.stopPropagation();
          if(!e.repeat){setPosition(undefined);onCancel();}
        } else if(key==='Escape') {
          e.preventDefault();e.stopPropagation();setPosition(undefined);onCancel();
        } else if(key==='ArrowDown'||key==='ArrowUp') {
          e.preventDefault();e.stopPropagation();
          if(!open) start();
          else setCursor(Math.max(0,Math.min(options.length-1,cursor+(key==='ArrowDown'?1:-1))));
        } else if(key==='Enter') {
          e.preventDefault();e.stopPropagation();
          if(!open && !onType) start();
          else if(current && open) choose(current);
          else if(onType) {setPosition(undefined);onCancel();}
        }
      }}
      style={{width:'100%',boxSizing:'border-box',padding:'0.5rem',border:'1px solid #0f766e',borderRadius:6,
        fontWeight:700,background:'var(--bg-secondary)',color:'var(--text-primary)'}}/>
    {open && createPortal(<div id={id} role="listbox" onMouseDown={e=>e.preventDefault()}
      style={{...position,zIndex:2147483646,overflowY:'auto',background:'white',border:'1px solid #94a3b8',
        boxShadow:'0 10px 28px #0f172a30',borderRadius:9,color:'#0f172a',fontSize:13}}>
      <div style={{padding:9,color:'#475569'}}>↑ ↓ Choose · Enter Confirm · Esc Cancel{onType && ' · Type a new batch to add it'}</div>
      {!options.length && <div style={{padding:10}}>{onType ? 'Enter a new batch number' : 'No matching batches'}</div>}
      {options.map((b,i)=><div key={b.id} id={id+'-'+i} role="option" aria-selected={cursor===i} aria-disabled={!!blocked(b)}
        onClick={()=>choose(b)} style={{padding:10,borderTop:'1px solid #e2e8f0',cursor:blocked(b)?'not-allowed':'pointer',
          background:cursor===i?'#ccfbf1':'white',display:'flex',flexWrap:'wrap',gap:12}}>
        <strong>{b.batchNumber}</strong><span>1×{b.conversionFactor || factor}</span>
        <span style={{color:expired(b.expiryDate)?'#b91c1c':'inherit'}}>{expired(b.expiryDate)?'Expired':'Exp'} {b.expiryDate?.slice(0,7)}</span>
        <strong style={{color:b.currentStock<=0?'#b45309':'#0f766e'}}>{b.currentStock<=0?'⚠ ':''}{b.currentStock} units</strong>
        <span>MRP ₹{Number(b.mrp).toFixed(2)}</span>
      </div>)}
    </div>,document.body)}
  </div>;
}
