"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import CallCard from "@/components/CallCard";
import Sentence from "@/components/Sentence";
import Main from "@/components/Main";
import { CardSkeleton, Skel } from "@/components/Skeleton";
import { fmtSol, friendlyError, listCalls, readPrice, short, type CallData, type PriceInfo } from "@/lib/chain";
import { useClusterNow } from "@/lib/hooks";
import { buildRecords, contested, winRate, wl, type Rec } from "@/lib/records";
import { sentenceText } from "@/lib/ui";
import { getConn } from "@/lib/wallet";

function Ring({ rate, label }: { rate: number | null; label: string }) {
  const R = 50, C = 2 * Math.PI * R;
  return (
    <div className="ring" role="img" aria-label={label}>
      <svg viewBox="0 0 120 120">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#9945FF" /><stop offset="1" stopColor="#14F195" /></linearGradient></defs>
        <circle cx="60" cy="60" r={R} fill="none" stroke="#24243A" strokeWidth="10" />
        {rate !== null && <circle cx="60" cy="60" r={R} fill="none" stroke="url(#g)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${C * rate} ${C}`} />}
      </svg>
      <div className="pct">{rate === null ? "–" : `${Math.round(rate * 100)}%`}</div>
    </div>
  );
}

export default function RecordPage() {
  const { address } = useParams<{ address: string }>();
  const now = useClusterNow();
  const pk = useMemo(() => { try { return new PublicKey(address); } catch { return null; } }, [address]);
  const [calls, setCalls] = useState<CallData[] | null>(null);
  const [price, setPrice] = useState<Record<number, PriceInfo | null>>({});
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!pk) return;
    listCalls(getConn(), pk).then(setCalls).catch((e) => setErr(friendlyError(e)));
    Promise.all([0, 1].map((a) => readPrice(getConn(), a).catch(() => null))).then(([s, b]) => setPrice({ 0: s, 1: b }));
  }, [pk]);

  if (!pk) return <Main narrow><h1 className="page">Not a valid wallet address</h1><p className="sub">Check the link.</p><Link href="/leaderboard" className="btn">See the leaderboard</Link></Main>;

  const rec: Rec | null = calls ? (buildRecords(calls).get(pk.toBase58()) ?? null) : null;
  const w = rec?.wins ?? 0, l = rec?.losses ?? 0, rate = rec ? winRate(rec) : null;
  const last20 = rec ? rec.results.slice(-20) : [];
  const countedCards = rec ? [...rec.open, ...rec.results.map((r) => r.call)].sort((a, b) => b.deadline - a.deadline) : [];

  return (
    <Main>
      <div className="rhead">
        {calls ? <Ring rate={rate} label={rate === null ? "No contested calls yet" : `Win rate ${Math.round(rate * 100)} percent`} /> : <Skel h={116} w={116} r={99} />}
        <div>
          <div className="label">Caller</div>
          <div className="stack">
            <h1 className="page figs" style={{ fontSize: 28 }}>{short(pk)}</h1>
            <button type="button" className="chip" onClick={async () => { try { await navigator.clipboard.writeText(pk.toBase58()); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } }}>{copied ? "Copied" : "Copy address"}</button>
          </div>
          <div className="stats" style={{ marginTop: 12 }}>
            <div className="stat"><div className="n">{calls ? wl({ wins: w, losses: l }) : "…"}</div><div className="l">Contested wins–losses</div></div>
            <div className="stat"><div className="n">{calls ? (rate === null ? "–" : `${Math.round(rate * 100)}%`) : "…"}</div><div className="l">Win rate</div></div>
            <div className="stat"><div className="n">{calls ? fmtSol(rec?.bondLost ?? 0n) : "…"}</div><div className="l">SOL bond lost</div></div>
          </div>
        </div>
      </div>
      <p className="small mute" style={{ marginTop: 14 }}>Only contested calls count: a call needs at least one bet against it. Calls nobody challenged are refunded and listed separately.</p>
      {err && <div className="msg err" role="alert">{err}</div>}

      <div className="section"><h2>Last {Math.min(20, last20.length) || 20} results</h2><span className="mute small">oldest to newest</span></div>
      {!calls ? <div className="ticks">{Array.from({ length: 10 }, (_, i) => <div key={i} className="skel" style={{ width: 26, height: 32 }} />)}</div>
        : last20.length === 0 ? <div className="empty"><p>No contested calls yet, so there is no record to show. A call counts once someone bets against it and it settles.</p><Link href="/new" className="btn">Make a call</Link></div>
        : <ul className="ticks" aria-label="Last results, oldest to newest">{last20.map((r) => (
            <li key={r.call.address.toBase58()}>
              <Link href={`/c/${r.call.address.toBase58()}`} className={`tick ${r.win ? "w" : "l"}`}
                aria-label={`${r.win ? "Win" : "Loss"}: ${sentenceText(r.call)}`} title={`${r.win ? "Win" : "Loss"}: ${sentenceText(r.call)}`}><span aria-hidden="true">{r.win ? "✓" : "✕"}</span></Link>
            </li>))}</ul>}

      <div className="section"><h2>Calls</h2><span className="mute small">contested and open</span></div>
      {!calls ? <div className="grid"><CardSkeleton compact /></div>
        : countedCards.length === 0 ? <div className="empty"><p>No contested or open calls from this wallet.</p><Link href="/new" className="btn ghost">Make a call</Link></div>
        : <div className="grid">{countedCards.map((c) => <CallCard key={c.address.toBase58()} call={c} compact now={now} rec={rec} price={price[c.asset]} href={`/c/${c.address.toBase58()}`} />)}</div>}

      <div className="section"><h2>Unchallenged, not counted</h2><span className="mute small">{rec ? `${rec.uncontested.length} call${rec.uncontested.length === 1 ? "" : "s"}` : ""}</span></div>
      {!calls ? <Skel h={48} />
        : !rec || rec.uncontested.length === 0 ? <div className="empty"><p>None. Every settled call from this wallet had someone on the other side.</p></div>
        : <div className="card" style={{ padding: "6px 14px" }}><table>
            <caption className="sr-only">Calls nobody bet against: refunded and not counted</caption>
            <thead><tr><th scope="col">Call</th><th scope="col" className="r">Bond</th><th scope="col">Outcome</th></tr></thead>
            <tbody>{rec.uncontested.map((c) => (
              <tr key={c.address.toBase58()}>
                <td><Link href={`/c/${c.address.toBase58()}`}><Sentence call={c} now={now} withBy /></Link></td>
                <td className="r num">{fmtSol(c.bond)} SOL</td><td>Unchallenged, not counted</td>
              </tr>))}</tbody></table></div>}
    </Main>
  );
}
