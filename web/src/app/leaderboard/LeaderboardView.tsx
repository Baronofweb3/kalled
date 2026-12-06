"use client";
import Link from "next/link";
import Main from "@/components/Main";
import { Skel } from "@/components/Skeleton";
import { TEST_WALLETS, TEST_WALLET_SET } from "@/config/test-wallets";
import { useBoard } from "@/lib/hooks";
import { fmtSol, short } from "@/lib/chain";
import { MIN_CONTESTED_FOR_BOARD, leaderboard, winRate, wl } from "@/lib/records";
import type { WireBoard } from "@/lib/wire";

export default function LeaderboardView({ initial }: { initial: WireBoard }) {
  const { board, err } = useBoard(initial);
  const rows = board ? leaderboard(board.recs, TEST_WALLET_SET) : [];
  const ranked = rows.filter((r) => !r.provisional).length;
  return (
    <Main narrow>
      <h1 className="page">Leaderboard</h1>
      <p className="sub">Every caller with at least one contested call: a call someone bet against that has settled. Callers with {MIN_CONTESTED_FOR_BOARD} or more are ranked by wins, then win rate. Callers with fewer are listed as provisional.</p>
      {err && !board && <div className="msg err" role="alert">{err}</div>}
      {!board && !err ? (
        <div className="card"><div style={{ display: "grid", gap: 12 }}><Skel h={22} /><Skel h={22} /><Skel h={22} /><Skel h={22} /></div></div>
      ) : rows.length === 0 ? (
        <div className="empty"><p>Nobody has a contested call yet. Make a call, get someone to bet against it, and it counts once it settles.</p><Link href="/new" className="btn">Make a call</Link></div>
      ) : (
        <div className="card" style={{ padding: "6px 14px" }}>
          <table>
            <caption className="sr-only">Callers ranked by contested wins; callers with fewer than {MIN_CONTESTED_FOR_BOARD} contested calls are provisional</caption>
            <thead><tr><th scope="col">#</th><th scope="col">Caller</th><th scope="col" className="r">W–L</th><th scope="col" className="r">Win rate</th><th scope="col" className="r">Bond lost</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.caller}>
                <td className="num">{r.rank ?? "–"}</td>
                <td><Link href={`/u/${r.caller}`} className="mono">{short(r.caller)}</Link>{r.provisional && <span className="tag">provisional</span>}</td>
                <td className="r num">{wl(r)}</td>
                <td className="r num">{Math.round((winRate(r) ?? 0) * 100)}%</td>
                <td className="r num">{fmtSol(r.bondLost)} SOL</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {board && rows.length > 0 && ranked === 0 && <p className="small mute">Nobody has {MIN_CONTESTED_FOR_BOARD} contested calls yet, so nobody is ranked. Everyone listed is provisional.</p>}
      <p className="small mute" style={{ marginTop: 18 }}>
        Not counted: {TEST_WALLETS.length} wallets that only run the project&apos;s automated tests are left off this board. Their calls are real and visible, and their record pages still work. The list is in <code>src/config/test-wallets.ts</code> and the README. Calls nobody bet against, and calls nobody settled, never count.
      </p>
    </Main>
  );
}
