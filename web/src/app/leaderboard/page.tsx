"use client";
import Link from "next/link";
import Main from "@/components/Main";
import { Skel } from "@/components/Skeleton";
import { useBoard } from "@/lib/hooks";
import { fmtSol, short } from "@/lib/chain";
import { MIN_CONTESTED_FOR_BOARD, leaderboard, winRate, wl } from "@/lib/records";

export default function Leaderboard() {
  const { board, err } = useBoard();
  const rows = board ? leaderboard(board.recs) : [];
  return (
    <Main narrow>
      <h1 className="page">Leaderboard</h1>
      <p className="sub">Callers with at least {MIN_CONTESTED_FOR_BOARD} contested calls, ranked by wins, then win rate. A call counts only if someone bet against it.</p>
      {err && <div className="msg err" role="alert">{err}</div>}
      {!board && !err ? (
        <div className="card"><div style={{ display: "grid", gap: 12 }}><Skel h={22} /><Skel h={22} /><Skel h={22} /><Skel h={22} /></div></div>
      ) : rows.length === 0 ? (
        <div className="empty"><p>No caller has {MIN_CONTESTED_FOR_BOARD} contested calls yet. Make a call, get challenged, and be the first on the board.</p><Link href="/new" className="btn">Make a call</Link></div>
      ) : (
        <div className="card" style={{ padding: "6px 14px" }}>
          <table>
            <caption className="sr-only">Callers ranked by contested wins</caption>
            <thead><tr><th scope="col">#</th><th scope="col">Caller</th><th scope="col" className="r">W–L</th><th scope="col" className="r">Win rate</th><th scope="col" className="r">Bond lost</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.caller}>
                <td className="num">{i + 1}</td>
                <td><Link href={`/u/${r.caller}`} className="mono">{short(r.caller)}</Link></td>
                <td className="r num">{wl(r)}</td>
                <td className="r num">{Math.round((winRate(r) ?? 0) * 100)}%</td>
                <td className="r num">{fmtSol(r.bondLost)} SOL</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </Main>
  );
}
