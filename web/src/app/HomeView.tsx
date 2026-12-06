"use client";
import Link from "next/link";
import CallCard from "@/components/CallCard";
import Main from "@/components/Main";
import { CardSkeleton } from "@/components/Skeleton";
import { TEST_WALLET_SET } from "@/config/test-wallets";
import { useBoard, useClusterNow } from "@/lib/hooks";
import { short } from "@/lib/chain";
import { leaderboard, winRate, wl } from "@/lib/records";
import { callState, isOther, isVerdict } from "@/lib/ui";
import type { WireBoard } from "@/lib/wire";
import Figures from "@/components/Figures";

const STEPS = [
  { h: "Call a price", t: "Pick SOL or BTC, above or below, and a time. Lock a SOL bond behind it." },
  { h: "Others take a side", t: "Anyone can back your call or bet against it before the deadline." },
  { h: "Pyth settles it", t: "Pyth's price at the deadline decides. The result goes on a public record." },
];

export default function HomeView({ initial }: { initial: WireBoard }) {
  const { board, err } = useBoard(initial);
  const now = useClusterNow(initial.serverNow);

  const items = (board?.calls ?? []).map((c) => ({ c, st: callState(c, now, board!.prices[c.asset]) }));
  const live = items.filter((x) => x.st === "open").sort((a, b) => a.c.deadline - b.c.deadline); // soonest closing first
  const waiting = items.filter((x) => x.st === "waiting" || x.st === "ready").sort((a, b) => b.c.deadline - a.c.deadline);
  const verdicts = items.filter((x) => isVerdict(x.st)).sort((a, b) => (b.c.settleTime || b.c.deadline) - (a.c.settleTime || a.c.deadline));
  const other = items.filter((x) => isOther(x.st)).sort((a, b) => Number(b.st === "missed") - Number(a.st === "missed") || b.c.deadline - a.c.deadline);
  const top = board ? leaderboard(board.recs, TEST_WALLET_SET).filter((r) => !r.provisional).slice(0, 10) : [];
  const card = (x: (typeof items)[number]) => (
    <CallCard key={x.c.address.toBase58()} call={x.c} compact now={now} rec={board!.recs.get(x.c.caller.toBase58())}
      price={board!.prices[x.c.asset]} href={`/c/${x.c.address.toBase58()}`} />
  );
  const loading = !board && !err;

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

      <section className="how" aria-label="How it works">
        <h2 className="sr-only">How it works</h2>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.h}><span className="n" aria-hidden="true">{i + 1}</span><div><b>{s.h}</b><span className="mute">{s.t}</span></div></li>
          ))}
        </ol>
        <p className="small mute"><b>Kalled out</b> means a call that turned out wrong: the caller&apos;s bond goes to the people who bet against it.</p>
      </section>

      {err && !board && <div className="msg err" role="alert">{err}</div>}

      <div className="section"><h2>Live calls</h2><span className="mute small">open for bets, soonest closing first</span></div>
      {loading ? <div className="grid"><CardSkeleton compact /><CardSkeleton compact /></div>
        : live.length === 0 ? <div className="empty"><p>No call is open for bets right now. Be the first to put a bond behind a price.</p><Link href="/new" className="btn">Make a call</Link></div>
        : <div className="grid">{live.slice(0, 6).map(card)}</div>}

      {waiting.length > 0 && (
        <>
          <div className="section"><h2>Waiting to settle</h2><span className="mute small">closed, the price is about to decide it</span></div>
          <div className="grid">{waiting.slice(0, 4).map(card)}</div>
        </>
      )}

      <div className="section"><h2>Recent verdicts</h2><span className="mute small">called it or kalled out</span></div>
      {loading ? <div className="grid"><CardSkeleton compact /></div>
        : verdicts.length === 0 ? <div className="empty"><p>No call has been settled with a verdict yet. They land here once a deadline passes and someone has bet against it.</p><Link href="/new" className="btn ghost">Start one</Link></div>
        : <div className="grid">{verdicts.slice(0, 6).map(card)}</div>}

      <div className="section"><h2>Top callers</h2><Link href="/leaderboard" className="small">Full leaderboard</Link></div>
      {loading ? <div className="strip"><div className="skel" style={{ height: 76, width: 170 }} /><div className="skel" style={{ height: 76, width: 170 }} /></div>
        : top.length === 0 ? <div className="empty"><p>Callers are ranked after 3 contested calls, meaning calls someone bet against. Nobody has reached that yet.</p><Link href="/leaderboard" className="btn ghost">See who is on the board</Link></div>
        : <div className="strip">{top.map((r) => (
            <Link key={r.caller} href={`/u/${r.caller}`} className="who2">
              <div className="mute small">#{r.rank}</div>
              <div className="mono">{short(r.caller)}</div>
              <div className="num"><b>{wl(r)}</b> <span className="mute small">{Math.round((winRate(r) ?? 0) * 100)}%</span></div>
            </Link>))}</div>}

      {other.length > 0 && (
        <details className="fold">
          <summary><span>Missed, refunded and unchallenged calls</span><span className="mute"><Figures>{other.length}</Figures></span></summary>
          <p className="small mute">These never reached a verdict and do not count on anyone&apos;s record. <b>Unsettled</b> calls missed their 5-minute price window; their stakes are safe and everyone can refund from 24 hours after the deadline. <b>Unchallenged</b> calls had nobody on the other side, so everyone was refunded.</p>
          <div className="grid">{other.map(card)}</div>
        </details>
      )}
    </Main>
  );
}
