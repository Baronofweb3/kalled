// Presentation helpers only: wording, time and number display, state names. No chain maths lives here.
import { ASSETS, SETTLE_WINDOW, VOID_AFTER, fmtUsd, outcomeOf, Status, type CallData, type PriceInfo } from "./chain";

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "13:40 UTC", with the date added when it is not the same UTC day as `now`: "9 Dec, 13:40 UTC". */
export function fmtClockUtc(ts: number, now?: number): string {
  const d = new Date(ts * 1000);
  const hm = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
  if (now !== undefined) {
    const n = new Date(now * 1000);
    if (n.getUTCFullYear() === d.getUTCFullYear() && n.getUTCMonth() === d.getUTCMonth() && n.getUTCDate() === d.getUTCDate()) return hm;
  }
  return `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}, ${hm}`;
}

/** 7384 -> "2:03:04", 59 -> "0:59", over a day -> "1d 02:03:04". */
export function hms(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  if (d) return `${d}d ${pad2(h)}:${pad2(m)}:${pad2(x)}`;
  if (h) return `${h}:${pad2(m)}:${pad2(x)}`;
  return `${m}:${pad2(x)}`;
}

export const assetName = (c: Pick<CallData, "asset">) => ASSETS[c.asset].name;

/** The call as a sentence, in parts so the UI can style the target. */
export function sentenceOf(c: CallData, now?: number) {
  return { asset: assetName(c), dir: c.above ? "above" : "below", target: fmtUsd(c.target), by: fmtClockUtc(c.deadline, now) };
}
export const sentenceText = (c: CallData, now?: number) => { const s = sentenceOf(c, now); return `${s.asset} ${s.dir} ${s.target} by ${s.by}`; };

/** Signed distance of price from target in percent (positive = price is above the target). */
export const distancePct = (price: bigint, target: bigint): number => (Number(price - target) / Number(target)) * 100;
export const fmtPct = (p: number): string => { const a = Math.abs(p); return `${a >= 10 ? a.toFixed(1) : a.toFixed(2)}%`; };

export type CallState = "open" | "waiting" | "ready" | "missed" | "voidable" | "right" | "wrong" | "unchallenged" | "voided";

export function callState(c: CallData, now: number, price: PriceInfo | null | undefined): CallState {
  if (c.status !== Status.Open) { const o = outcomeOf(c); return o === "open" ? "open" : o; }
  if (now < c.deadline) return "open";
  if (now >= c.deadline + VOID_AFTER) return "voidable";
  if (price && price.full && price.publishTime >= c.deadline && price.publishTime <= c.deadline + SETTLE_WINDOW) return "ready";
  if (price && price.publishTime > c.deadline + SETTLE_WINDOW) return "missed";
  return "waiting";
}

/** Chip text per state. Words carry the meaning; colour is only decoration. */
export const CHIP_LABEL: Record<CallState, string> = {
  open: "Open", waiting: "Closed, waiting", ready: "Ready to settle", missed: "Price window missed", voidable: "Can be voided",
  right: "Settled", wrong: "Settled", unchallenged: "Refunded", voided: "Refunded",
};
export const STATE_LABEL: Record<CallState, string> = {
  open: "Open", waiting: "Closed, waiting for price", ready: "Ready to settle", missed: "Price window missed",
  voidable: "Can be voided", right: "Called it", wrong: "Kalled out", unchallenged: "Unchallenged, refunded", voided: "Voided, refunded",
};
