export const Skel = ({ h = 16, w = "100%", r = 10 }: { h?: number; w?: number | string; r?: number }) => (
  <div className="skel" style={{ height: h, width: w, borderRadius: r }} aria-hidden="true" />
);
/** Placeholder with the same footprint as a Call Card, so the page does not jump when data arrives. */
export function CardSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`ticket${compact ? " compact" : ""}`} role="status" aria-label="Loading call">
      <Skel h={28} w="55%" r={99} /><div style={{ height: 18 }} />
      <Skel h={compact ? 28 : 44} w="85%" /><div style={{ height: 8 }} /><Skel h={16} w="40%" />
      <div className="perf" /><Skel h={compact ? 40 : 52} /><div style={{ height: 16 }} /><Skel h={12} r={99} />
    </div>
  );
}
