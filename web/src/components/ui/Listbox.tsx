"use client";
// Branded dropdown (replaces the OS <select> menu). WAI-ARIA "select-only combobox": the button keeps focus,
// arrows move through the options, Enter/Space choose, Escape closes. Disabled options are visible but not choosable.
import { useEffect, useId, useRef, useState } from "react";

export interface Opt<T> { value: T; label: string; initial: string; disabled?: boolean; tag?: string }

export default function Listbox<T extends string | number>({ label, value, onChange, options }: {
  label: string; value: T; onChange(v: T): void; options: Opt<T>[];
}) {
  const uid = useId();
  const selIdx = Math.max(0, options.findIndex((o) => o.value === value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selIdx);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open]);

  const ok = (i: number) => !options[i].disabled;
  const step = (from: number, dir: 1 | -1) => { let i = from; for (let n = 0; n < options.length; n++) { i = (i + dir + options.length) % options.length; if (ok(i)) return i; } return from; };
  const choose = (i: number) => { if (!ok(i)) return; onChange(options[i].value); setOpen(false); };
  const openAt = () => { setActive(selIdx); setOpen(true); };

  function onKey(e: React.KeyboardEvent) {
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); open ? setActive((a) => step(a, 1)) : openAt(); break;
      case "ArrowUp": e.preventDefault(); open ? setActive((a) => step(a, -1)) : openAt(); break;
      case "Home": if (open) { e.preventDefault(); setActive(step(options.length - 1, 1)); } break;
      case "End": if (open) { e.preventDefault(); setActive(step(0, -1)); } break;
      case "Enter": case " ": e.preventDefault(); open ? choose(active) : openAt(); break;
      case "Escape": if (open) { e.preventDefault(); setOpen(false); } break;
      case "Tab": setOpen(false); break;
    }
  }

  const cur = options[selIdx];
  return (
    <div className="lb" ref={root}>
      <span id={`${uid}-label`} className="sr-only">{label}</span>
      <button type="button" role="combobox" className="lb-btn" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${uid}-list`}
        aria-labelledby={`${uid}-label ${uid}-cur`} aria-activedescendant={open ? `${uid}-o${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openAt())} onKeyDown={onKey}>
        <span className="lb-i" aria-hidden="true">{cur.initial}</span>
        <span id={`${uid}-cur`} className="lb-name">{cur.label}</span>
        <svg className="lb-chev" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 8l5 5 5-5" /></svg>
      </button>
      {open && (
        <ul role="listbox" id={`${uid}-list`} className="lb-list" aria-labelledby={`${uid}-label`}>
          {options.map((o, i) => (
            <li key={String(o.value)} id={`${uid}-o${i}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled || undefined}
              className={`lb-opt${i === active ? " is-active" : ""}${o.disabled ? " is-disabled" : ""}`}
              onMouseEnter={() => ok(i) && setActive(i)} onMouseDown={(e) => { e.preventDefault(); choose(i); }}>
              <span className="lb-i" aria-hidden="true">{o.initial}</span>
              <span className="lb-name">{o.label}</span>
              {o.tag && <span className="lb-tag">{o.tag}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
