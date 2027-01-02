// React controls (including the POS and purchase grids) handle their own keys first.
const scopeSelector = 'form, dialog, [role="dialog"], .modal-card, .modal-overlay, main, [data-key-scope]';
const fieldSelector = 'input, select, textarea, [data-key-step]';

function scopeOf(el: HTMLElement) {
  return el.closest<HTMLElement>(scopeSelector) ?? document.getElementById('root')!;
}

function available(el: HTMLElement) {
  return !el.matches(':disabled, [readonly], [tabindex="-1"]') &&
    !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    !(el instanceof HTMLInputElement && /^(button|submit|reset|hidden|image|file|range|color|checkbox|radio)$/.test(el.type)) &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

function focusField(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLInputElement && !['date','time','month','datetime-local'].includes(el.type)) el.select();
}

function fieldsIn(scope: HTMLElement) {
  return Array.from(scope.querySelectorAll<HTMLElement>(fieldSelector))
    .filter(el => scopeOf(el) === scope && available(el));
}

export function installKeyboardNavigation() {
  let movedBack = false;
  let backspaceOrigin: EventTarget | null = null;
  function guard(e: KeyboardEvent) {
    if (!(e.target instanceof HTMLElement) || !e.target.matches(fieldSelector)) return;
    if (!e.repeat && e.key === 'Backspace') {
      movedBack = false;
      backspaceOrigin = e.target;
    }
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    // Holding a key must never carry deletion or an action into another field.
    if (e.repeat && (e.key === 'Enter' || (e.key === 'Backspace' && (movedBack || e.target !== backspaceOrigin)))) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function navigate(e: KeyboardEvent) {
    const el = e.target;
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ||
        !(el instanceof HTMLElement) || el !== document.activeElement ||
        !el.matches(fieldSelector) || !available(el)) return;
    if (el instanceof HTMLButtonElement && e.key === 'Enter') return;
    const scope = scopeOf(el);
    const arrow = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (el.hasAttribute('data-picker') && (arrow || e.key === 'Enter') &&
        (arrow || (el as HTMLInputElement).value.trim() || scope.querySelector('[data-highlight]'))) {
      const options = Array.from(scope.querySelectorAll<HTMLElement>('[data-picker-option]'));
      const current = options.findIndex(option => option.hasAttribute('data-highlight'));
      e.preventDefault();
      if (!options.length) return;
      if (!arrow) {
        options[Math.max(0, current)].click();
        return;
      }
      const next = options[Math.min(options.length - 1, Math.max(0, current + arrow))];
      options[current]?.removeAttribute('data-highlight');
      next.setAttribute('data-highlight', '');
      next.scrollIntoView({block:'nearest'});
      return;
    }
    if (el.hasAttribute('data-batch') && arrow) {
      const batches = Array.from(scope.querySelectorAll<HTMLElement>('[data-batch]'));
      const next = batches[batches.indexOf(el) + arrow];
      e.preventDefault();
      next?.click();
      next?.focus();
      return;
    }
    const back = e.key === 'Backspace';
    if (!back && e.key !== 'Enter') return;
    if (back && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
        && (el.value !== '' || el.validity.badInput)) return;
    if (back && e.repeat) { e.preventDefault(); return; }
    const fields = fieldsIn(scope);
    const index = fields.indexOf(el);
    if (index < 0) return;
    const next = fields[index + (back ? -1 : 1)];
    if (!next) return;
    e.preventDefault();
    movedBack = back;
    focusField(next);
  }

  // Keep focus inside newly opened entry dialogs. Never steal focus on ordinary re-renders.
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement) || !node.isConnected) continue;
      // The supplier picker replaces its search control after each line.
      if (document.activeElement === document.body) {
        const picker = node.matches('[data-picker]') ? node : node.querySelector<HTMLElement>('[data-picker]');
        if (picker && available(picker) && !node.matches('.modal-card, form, .modal-overlay') &&
            !node.querySelector('.modal-card, form')) focusField(picker);
      }
      const selector = '.modal-card, .modal-overlay, form, [role="dialog"]';
      const dialog = node.matches(selector) ? node : node.querySelector<HTMLElement>(selector);
      if (!dialog || dialog.contains(document.activeElement)) continue;
      const first = Array.from(dialog.querySelectorAll<HTMLElement>(fieldSelector)).find(available);
      if (first) focusField(first);
    }
  });
  observer.observe(document.getElementById('root')!, {childList:true, subtree:true});
  function clearHighlight(e: Event) {
    if (e.target instanceof HTMLElement && e.target.hasAttribute('data-picker'))
      scopeOf(e.target).querySelector('[data-highlight]')?.removeAttribute('data-highlight');
  }
  document.addEventListener('input', clearHighlight);
  document.addEventListener('keydown', guard, true);
  document.addEventListener('keydown', navigate);
  return () => {
    observer.disconnect();
    document.removeEventListener('input', clearHighlight);
    document.removeEventListener('keydown', guard, true);
    document.removeEventListener('keydown', navigate);
  };
}
