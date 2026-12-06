// In Space Grotesk the digit 0 is indistinguishable from the letter O ("0W-1L" reads as "OW-1L"), and the font has no
// alternate zero. Wrap bare numbers in this to set only the zeros in JetBrains Mono, whose zero has a dot.
import { Fragment } from "react";

export default function Figures({ children }: { children: string | number }) {
  const parts = String(children).split("0");
  return (
    <>
      {parts.map((p, i) => (i === 0 ? p : <Fragment key={i}><span className="zero">0</span>{p}</Fragment>))}
    </>
  );
}
