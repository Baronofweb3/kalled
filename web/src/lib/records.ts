// Caller records and the leaderboard, derived from the call accounts. Only CONTESTED calls (someone bet
// against) count as a win or a loss; unchallenged and voided calls are listed separately and never counted.
import { outcomeOf, type CallData } from "./chain";

export interface Rec {
  caller: string;
  wins: number; losses: number; bondLost: bigint;
  /** contested results, oldest first */
  results: { call: CallData; win: boolean }[];
  open: CallData[]; uncontested: CallData[]; total: number;
}

export function buildRecords(calls: CallData[]): Map<string, Rec> {
  const m = new Map<string, Rec>();
  for (const c of calls) {
    const k = c.caller.toBase58();
    const r = m.get(k) ?? { caller: k, wins: 0, losses: 0, bondLost: 0n, results: [], open: [], uncontested: [], total: 0 };
    r.total++;
    const o = outcomeOf(c);
    if (o === "right") { r.wins++; r.results.push({ call: c, win: true }); }
    else if (o === "wrong") { r.losses++; r.bondLost += c.bond; r.results.push({ call: c, win: false }); }
    else if (o === "open") r.open.push(c);
    else r.uncontested.push(c);
    m.set(k, r);
  }
  for (const r of m.values()) r.results.sort((a, b) => (a.call.settleTime || a.call.deadline) - (b.call.settleTime || b.call.deadline));
  return m;
}

export const contested = (r: Pick<Rec, "wins" | "losses">) => r.wins + r.losses;
export const winRate = (r: Pick<Rec, "wins" | "losses">): number | null => (contested(r) ? r.wins / contested(r) : null);
export const wl = (r: Pick<Rec, "wins" | "losses">) => `${r.wins}W–${r.losses}L`;

export const MIN_CONTESTED_FOR_BOARD = 3;

export interface LbRow extends Rec { /** fewer than 3 contested calls: listed, but not ranked */ provisional: boolean; rank: number | null }

/**
 * Every caller with at least 1 contested call (a call someone bet against that has settled), except the excluded wallets.
 * Callers with 3 or more are ranked (wins, then win rate, then fewer losses); the rest are listed after them as provisional.
 * Nothing is invented or edited: these are the on-chain results.
 */
export function leaderboard(recs: Map<string, Rec>, exclude: ReadonlySet<string> = new Set()): LbRow[] {
  const order = (a: Rec, b: Rec) => b.wins - a.wins || (winRate(b)! - winRate(a)!) || a.losses - b.losses;
  const all = [...recs.values()].filter((r) => contested(r) >= 1 && !exclude.has(r.caller));
  const ranked = all.filter((r) => contested(r) >= MIN_CONTESTED_FOR_BOARD).sort(order);
  const provisional = all.filter((r) => contested(r) < MIN_CONTESTED_FOR_BOARD).sort(order);
  return [
    ...ranked.map((r, i): LbRow => ({ ...r, provisional: false, rank: i + 1 })),
    ...provisional.map((r): LbRow => ({ ...r, provisional: true, rank: null })),
  ];
}
