// The one text-input style for the whole site: same radius, border, focus ring and disabled state everywhere.
// Optional prefix ("$") and suffix ("SOL") sit inside the field. `tone` colours the text (above = green, below = purple).
import type { ComponentProps } from "react";

export default function InputBox({ prefix, suffix, invalid, big, tone, className = "", ...rest }: ComponentProps<"input"> & {
  prefix?: string; suffix?: string; invalid?: boolean; big?: boolean; tone?: "up" | "down";
}) {
  return (
    <span className={`ibox${big ? " big" : ""}${tone ? ` ${tone}` : ""}${invalid ? " is-invalid" : ""}${rest.disabled ? " is-disabled" : ""} ${className}`}>
      {prefix && <span className="ibox-p" aria-hidden="true">{prefix}</span>}
      <input {...rest} aria-invalid={invalid || undefined} />
      {suffix && <span className="ibox-s" aria-hidden="true">{suffix}</span>}
    </span>
  );
}
