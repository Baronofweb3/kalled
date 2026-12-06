// The ONE design-token file. The site's CSS variables are generated from it (see layout.tsx) and the generated share
// images import the same object, so a colour or radius is changed in exactly one place.
export const tokens = {
  color: {
    bg: "#08080D", surface: "#111118", raised: "#181822", border: "#24243A", edge: "#6E6E8F",
    text: "#F4F4F8", muted: "#8B8BA3",
    // Borders of INTERACTIVE controls (inputs, dropdowns, segmented controls, chips, outlined buttons). `border` stays for
    // cards and section edges. controlBorder is the border colour lifted (same hue and saturation) just far enough to give
    // 3:1 against the page (3.52), cards (3.31) and the hover fill (3.10), as WCAG 1.4.11 asks of a control's outline.
    controlBorder: "#61619C",
    purple: "#9945FF", purpleText: "#B58BFF", // purpleText is the lighter tint used for purple TEXT (AA contrast)
    green: "#14F195", red: "#FF4D6D",
  },
  radius: { control: "12px", card: "16px", ticket: "20px", pill: "999px" },
  control: { height: "48px" },
  focus: { width: "2px", offset: "2px" },
  disabledOpacity: "0.45",
} as const;

/** Meaning of colour, one rule everywhere: above = green, below = purple, red only for wrong verdicts and errors. */
export const dirColor = (above: boolean) => (above ? tokens.color.green : tokens.color.purpleText);

export function tokensCss(): string {
  const c = tokens.color, r = tokens.radius;
  return `:root{
  --bg:${c.bg};--surface:${c.surface};--raised:${c.raised};--border:${c.border};--edge:${c.edge};
  --text:${c.text};--muted:${c.muted};
  --purple:${c.purple};--purple-text:${c.purpleText};--green:${c.green};--red:${c.red};
  --grad:linear-gradient(90deg,${c.purple},${c.green});
  --radius:${r.card};--r-control:${r.control};--r-card:${r.card};--r-ticket:${r.ticket};--r-pill:${r.pill};
  --control-h:${tokens.control.height};--control-bg:${c.surface};--control-border:${c.controlBorder};--control-hover:${c.raised};
  --ring-w:${tokens.focus.width};--ring-o:${tokens.focus.offset};--disabled:${tokens.disabledOpacity};
  --head:var(--font-head),system-ui,sans-serif;--body:var(--font-body),system-ui,sans-serif;--mono:var(--font-mono),ui-monospace,monospace;
}`;
}
