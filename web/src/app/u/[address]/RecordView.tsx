"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import CallCard from "@/components/CallCard";
import Figures from "@/components/Figures";
import Main from "@/components/Main";
import Sentence from "@/components/Sentence";
import { CardSkeleton, Skel } from "@/components/Skeleton";
import { TEST_WALLET_SET } from "@/config/test-wallets";
import { fmtSol, short } from "@/lib/chain";
import { useBoard, useClusterNow } from "@/lib/hooks";
import { winRate, wl, type Rec } from "@/lib/records";
import { STATE_LABEL, callState, refundFrom, fmtClockUtc, sentenceText } from "@/lib/ui";
import type { WireBoard } from "@/lib/wire";

function Ring({ rate, label }: { rate: number | null; label: string }) {
  const R = 50, C = 2 * Math.PI * R;
  return (
    <div className="ring" role="img" aria-label={label}>
      <svg viewBox="0 0 120 120">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#9945FF" /><stop offset="1" stopColor="#14F195" /></linearGradient></defs>
        <circle cx="60" cy="60" r={R} fill="none" stroke="#24243A" strokeWidth="10" />
        {rate !== null && <circle cx="60" cy="60" r={R} fill="none" stroke="url(#g)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${C * rate} ${C}`} />}
      </svg>
      <div className="pct">{rate === null ? "–" : <Figures>{`${Math.round(rate * 100)}%`}</Figures>}</div>
    </div>
  );
}

export default function RecordView({ address, initial }: { address: string; initial: WireBoard }) {
  const pk = useMemo(() => { try { return new PublicKey(address); } catch { return null; } }, [address]);
  const { board, err } = useBoard(initial, pk ? address : undefined);
  const now = useClusterNow(initial.serverNow);
  const [copied, setCopied] = useState(false);

  if (!pk) return <Main narrow><h1 className="page">Not a valid wallet address</h1><p className="sub">Check the link.</p><Link href="/leaderboard" className="btn">See the leaderboard</Link></Main>;

  const rec: Rec | null = board ? (board.recs.get(pk.toBase58()) ?? null) : null;
  const w = rec?.wins ?? 0, l = rec?.losses ?? 0, rate = rec ? winRate(rec) : null;
  const last20 = rec ? rec.results.slice(-20) : [];
  const openItems = rec ? rec.open.map((c) => ({ c, st: callState(c, now, board!.prices[c.asset]) })) : [];
  const live = openItems.filter((x) => x.st === "open" || x.st === "waiting" || x.st === "ready");
  const missed = openItems.filter((x) => x.st === "missed");
  const countedCards = rec ? [...live.map((x) => x.c), ...rec.results.map((r) => r.call)].sort((a, b) => b.deadline - a.deadline) : [];
  const price = (a: number) => board?.prices[a] ?? null;
  const isTest = TEST_WALLET_SET.has(pk.toBase58());
  const heading = last20.length === 0 ? "Results" : last20.length === 1 ? "Last result" : `Last ${last20.length} results`;

  return (
    <Main>
      <div className="rhead">
        {board ? <Ring rate={rate} label={rate === null ? "No contested calls yet" : `Win rate ${Math.round(rate * 100)} percent`} /> : <Skel h={116} w={116} r={99} />}
        <div>
          <div className="label">Caller{isTest ? " (automated test wallet, not on the leaderboard)" : ""}</div>
          <div className="stack">
            <h1 className="page figs" style={{ fontSize: 28 }}>{short(pk)}</h1>
            <button type="button" className="chip" onClick={async () => { try { await navigator.clipboard.writeText(pk.toBase58()); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } }}>{copied ? "Copied" : "Copy address"}</button>
          </div>
          <div className="stats" style={{ marginTop: 12 }}>
            <div className="stat"><div className="n">{board ? <Figures>{wl({ wins: w, losses: l })}</Figures> : "…"}</div><div className="l">Contested wins–losses</div></div>
            <div className="stat"><div className="n">{board ? (rate === null ? "–" : <Figures>{`${Math.round(rate * 100)}%`}</Figures>) : "…"}</div><div className="l">Win rate</div></div>
            <div className="stat"><div className="n">{board ? <Figures>{fmtSol(rec?.bondLost ?? 0n)}</Figures> : "…"}</div><div className="l">SOL bond lost</div></div>
            <div className="stat"><div className="n">{board ? <Figures>{missed.length}</Figures> : "…"}</div><div className="l">{board ? `unsettled (refundable)` : "unsettled"}</div></div>
          </div>
        </div>
      </div>
      <p className="small mute" style={{ marginTop: 14 }}>Only contested calls count: a call needs at least one bet against it and a verdict. Unsettled and unchallenged calls are refundable and listed apart.</p>
      {err && !board && <div className="msg err" role="alert">{err}</div>}

      <div className="section"><h2>{heading}</h2><span className="mute small">oldest to newest</span></div>
      {!board ? <div className="ticks">{Array.from({ length: 10 }, (_, i) => <div key={i} className="skel" style={{ width: 26, height: 32 }} />)}</div>
        : last20.length === 0 ? <div className="empty"><p>No contested calls yet, so there is no record to show. A call counts once someone bets against it and it settles.</p><Link href="/new" className="btn">Make a call</Link></div>
        : <ul className="ticks" aria-label={`${heading}, oldest to newest`}>{last20.map((r) => (
            <li key={r.call.address.toBase58()}>
              <Link href={`/c/${r.call.address.toBase58()}`} className={`tick ${r.win ? "w" : "l"}`}
                aria-label={`${r.win ? "Win" : "Loss"}: ${sentenceText(r.call)}`} title={`${r.win ? "Win" : "Loss"}: ${sentenceText(r.call)}`}><span aria-hidden="true">{r.win ? "✓" : "✕"}</span></Link>
            </li>))}</ul>}

      <div className="section"><h2>Calls</h2><span className="mute small">contested, open and waiting</span></div>
      {!board ? <div className="grid"><CardSkeleton compact /></div>
        : countedCards.length === 0 ? <div className="empty"><p>No contested, open or waiting calls from this wallet.</p><Link href="/new" className="btn ghost">Make a call</Link></div>
        : <div className="grid">{countedCards.map((c) => <CallCard key={c.address.toBase58()} call={c} compact now={now} rec={rec} price={price(c.asset)} href={`/c/${c.address.toBase58()}`} />)}</div>}

      {board && missed.length > 0 && (
        <>
          <div className="section"><h2>Unsettled, price window missed</h2><span className="mute small"><Figures>{missed.length}</Figures> refundable</span></div>
          <p className="small mute" style={{ marginTop: 0 }}>Nobody settled these in time. The stakes are safe and everyone can refund from 24 hours after each deadline. They do not count as wins or losses.</p>
          <div className="grid">{missed.map((x) => <CallCard key={x.c.address.toBase58()} call={x.c} compact now={now} rec={rec} price={price(x.c.asset)} href={`/c/${x.c.address.toBase58()}`} />)}</div>
        </>
      )}

      <div className="section"><h2>Unchallenged or refunded, not counted</h2><span className="mute small">{rec ? <>{rec.uncontested.length} call{rec.uncontested.length === 1 ? "" : "s"}</> : ""}</span></div>
      {!board ? <Skel h={48} />
        : !rec || rec.uncontested.length === 0 ? <div className="empty"><p>None. Every settled call from this wallet had someone on the other side.</p></div>
        : <div className="card" style={{ padding: "6px 14px" }}><table>
            <caption className="sr-only">Calls nobody bet against, or that were refunded: not counted</caption>
            <thead><tr><th scope="col">Call</th><th scope="col" className="r">Bond</th><th scope="col">Outcome</th></tr></thead>
            <tbody>{rec.uncontested.map((c) => (
              <tr key={c.address.toBase58()}>
                <td><Link href={`/c/${c.address.toBase58()}`}><Sentence call={c} now={now} withBy /></Link></td>
                <td className="r num">{fmtSol(c.bond)} SOL</td><td>{STATE_LABEL[callState(c, now, null)]}</td>
              </tr>))}</tbody></table></div>}
    </Main>
  );
}
