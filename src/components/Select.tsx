// Dropdown in the Soft style (a native <select> can't be styled the same on both platforms).
import { useEffect, useRef, useState } from 'preact/hooks';
import { isMac } from '../platform';
import { IconChevron, IconUpDown } from './icons';

export interface Option<T extends string | number> { value: T; label: string }

export function Select<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: Option<T>[]; onChange: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    setFocus(Math.max(0, options.findIndex((o) => o.value === value)));
    box.current?.focus();
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const pick = (v: T) => {
    setOpen(false);
    btn.current?.focus();
    if (v !== value) onChange(v);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setFocus((f) => Math.min(options.length - 1, f + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFocus((f) => Math.max(0, f - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setFocus(0); }
    else if (e.key === 'End') { e.preventDefault(); setFocus(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(options[focus].value); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
  };

  return (
    <div style={{ position: 'relative' }}>
      <button ref={btn} type="button" class="select-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current?.label}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}>
        <span>{current?.label}</span>
        {isMac ? <IconUpDown size={12} color="var(--muted)" /> : <IconChevron size={12} color="var(--muted)" />}
      </button>
      {open && (
        <div ref={box} class="listbox" role="listbox" tabIndex={-1} aria-label={label} onKeyDown={onKey}
          aria-activedescendant={`opt-${label}-${focus}`} style={{ top: 'calc(100% + 4px)', left: 0 }}>
          {options.map((o, i) => (
            <div id={`opt-${label}-${i}`} key={String(o.value)} role="option" aria-selected={o.value === value}
              class={i === focus ? 'focus' : ''} onMouseEnter={() => setFocus(i)} onClick={() => pick(o.value)}>
              {o.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
