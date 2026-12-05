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
/** At least 3 contested calls, ranked by wins, then win rate, then fewer losses. */
export function leaderboard(recs: Map<string, Rec>): Rec[] {
  return [...recs.values()]
    .filter((r) => contested(r) >= MIN_CONTESTED_FOR_BOARD)
    .sort((a, b) => b.wins - a.wins || (winRate(b)! - winRate(a)!) || a.losses - b.losses);
}
