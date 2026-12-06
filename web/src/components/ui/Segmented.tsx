"use client";
// Branded two-or-three-way choice (replaces <select> and radio buttons). A radio group: arrows move the choice.
// tone "up" = green (above), "down" = purple (below), "plain" = neutral. Selected is filled; the rest are outlined and muted.
import { useRef, type ReactNode } from "react";

export interface SegOpt<T> { value: T; label: string; tone?: "up" | "down" | "plain"; icon?: ReactNode }

export const ArrowUp = () => (<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 16V4M4.5 9.5L10 4l5.5 5.5" /></svg>);
export const ArrowDown = () => (<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 4v12M4.5 10.5L10 16l5.5-5.5" /></svg>);

export default function Segmented<T extends string | number>({ label, value, onChange, options, className = "" }: {
  label: string; value: T; onChange(v: T): void; options: SegOpt<T>[]; className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: React.KeyboardEvent, i: number) {
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const n = (i + dir + options.length) % options.length;
    onChange(options[n].value); refs.current[n]?.focus();
  }
  return (
    <div role="radiogroup" aria-label={label} className={`seg2 ${className}`}>
      {options.map((o, i) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1}
          ref={(el) => { refs.current[i] = el; }} className={`seg2-opt ${o.tone ?? "plain"}`} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}>
          {o.icon}<span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
