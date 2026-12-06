"use client";
// Target-price field: "$" inside the field, thousands separators as you type (97,500.50), never truncated.
// `value` is the raw number text without commas ("97500.5"); the caret stays where you were typing.
import { useLayoutEffect, useRef } from "react";
import InputBox from "./InputBox";

export const formatPrice = (raw: string) => {
  const [i, d] = raw.split(".");
  const ii = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return d === undefined ? ii : `${ii}.${d}`;
};
/** Keep digits and one dot, drop leading zeros, at most 8 decimals (the program stores 8). */
export function cleanPrice(s: string): string {
  let t = s.replace(/[^0-9.]/g, "");
  const dot = t.indexOf(".");
  if (dot >= 0) t = t.slice(0, dot + 1) + t.slice(dot + 1).replace(/\./g, "");
  const [i, d] = t.split(".");
  const ii = i.replace(/^0+(?=\d)/, "");
  return d === undefined ? ii : `${ii}.${d.slice(0, 8)}`;
}

export default function PriceInput({ id, value, onChange, placeholder, invalid, describedBy, tone }: {
  id: string; value: string; onChange(raw: string): void; placeholder?: string; invalid?: boolean; describedBy?: string; tone?: "up" | "down";
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null); // how many digits/dots sit left of the caret

  useLayoutEffect(() => {
    if (caret.current === null || !ref.current) return;
    const f = formatPrice(value);
    let left = caret.current, pos = 0;
    while (pos < f.length && left > 0) { if (f[pos] !== ",") left--; pos++; }
    ref.current.setSelectionRange(pos, pos);
    caret.current = null;
  }, [value]);

  return (
    <InputBox id={id} ref={ref} big prefix="$" tone={tone} invalid={invalid} inputMode="decimal" autoComplete="off" spellCheck={false}
      placeholder={placeholder} value={formatPrice(value)} aria-describedby={describedBy}
      onChange={(e) => {
        const el = e.target;
        caret.current = el.value.slice(0, el.selectionStart ?? 0).replace(/[^0-9.]/g, "").length;
        onChange(cleanPrice(el.value));
      }} />
  );
}
