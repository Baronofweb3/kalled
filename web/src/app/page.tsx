"use client";
import Link from "next/link";
import CallCard from "@/components/CallCard";
import Main from "@/components/Main";
import { CardSkeleton } from "@/components/Skeleton";
import { useBoard, useClusterNow } from "@/lib/hooks";
import { Status } from "@/lib/chain";
import { leaderboard, wl, winRate } from "@/lib/records";
import { short } from "@/lib/chain";

export default function Home() {
  const { board, err } = useBoard();
  const now = useClusterNow();

  const open = board?.calls.filter((c) => c.status === Status.Open) ?? [];
  const live = open.filter((c) => c.deadline > now).sort((a, b) => a.deadline - b.deadline); // soonest closing first
  const waiting = open.filter((c) => c.deadline <= now).sort((a, b) => b.deadline - a.deadline);
  const settled = board?.calls.filter((c) => c.status !== Status.Open).sort((a, b) => (b.settleTime || b.deadline) - (a.settleTime || a.deadline)) ?? [];
  const top = board ? leaderboard(board.recs).slice(0, 10) : [];

  return (
    <Main>
      <section className="hero">
        <h1>Call it. Back it.<br /><span className="grad">Get kalled out.</span></h1>
        <p>A public on-chain record of who calls markets right, with money on it.</p>
        <div className="cta">
          <Link href="/new" className="btn lg">Make a call</Link>
          <Link href="/leaderboard" className="btn lg ghost">Leaderboard</Link>
        </div>
      </section>

      {err && <div className="msg err" role="alert">{err}</div>}

      <div className="section"><h2>Live calls</h2><span className="mute small">soonest closing first</span></div>
      {!board && !err ? (
        <div className="grid"><CardSkeleton compact /><CardSkeleton compact /></div>
      ) : live.length === 0 ? (
        <div className="empty"><p>No live calls right now. Be the first to put a bond behind a price.</p><Link href="/new" className="btn">Make a call</Link></div>
      ) : (
        <div className="grid">{live.slice(0, 6).map((c) => (
          <CallCard key={c.address.toBase58()} call={c} compact now={now} rec={board!.recs.get(c.caller.toBase58())}
            price={board!.prices[c.asset]} href={`/c/${c.address.toBase58()}`} />))}</div>
      )}

      {waiting.length > 0 && (
        <>
          <div className="section"><h2>Waiting to settle</h2><span className="mute small">deadline passed, no verdict yet</span></div>
          <div className="grid">{waiting.slice(0, 4).map((c) => (
            <CallCard key={c.address.toBase58()} call={c} compact now={now} rec={board!.recs.get(c.caller.toBase58())}
              price={board!.prices[c.asset]} href={`/c/${c.address.toBase58()}`} />))}</div>
        </>
      )}

      <div className="section"><h2>Recently settled</h2><span className="mute small">the verdicts</span></div>
      {!board && !err ? (
        <div className="grid"><CardSkeleton compact /></div>
      ) : settled.length === 0 ? (
        <div className="empty"><p>Nothing has settled yet. Verdicts land here once a deadline passes.</p><Link href="/new" className="btn ghost">Start one</Link></div>
      ) : (
        <div className="grid">{settled.slice(0, 6).map((c) => (
          <CallCard key={c.address.toBase58()} call={c} compact now={now} rec={board!.recs.get(c.caller.toBase58())} href={`/c/${c.address.toBase58()}`} />))}</div>
      )}

      <div className="section"><h2>Top callers</h2><Link href="/leaderboard" className="small">Full leaderboard</Link></div>
      {!board && !err ? (
        <div className="strip"><div className="skel" style={{ height: 76, width: 170 }} /><div className="skel" style={{ height: 76, width: 170 }} /></div>
      ) : top.length === 0 ? (
        <div className="empty"><p>Callers show up here after 3 contested calls, meaning calls someone bet against.</p><Link href="/new" className="btn ghost">Make a call</Link></div>
      ) : (
        <div className="strip">{top.map((r, i) => (
          <Link key={r.caller} href={`/u/${r.caller}`} className="who2">
            <div className="mute small">#{i + 1}</div>
            <div className="mono">{short(r.caller)}</div>
            <div className="num"><b>{wl(r)}</b> <span className="mute small">{Math.round((winRate(r) ?? 0) * 100)}%</span></div>
          </Link>))}</div>
      )}
    </Main>
  );
}
