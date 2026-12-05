"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { callTitle, fmtSol, fmtTime, listCalls, outcomeOf, short, type CallData } from "@/lib/chain";
import { getConn } from "@/lib/wallet";
import { useClusterNow } from "@/lib/hooks";
import { friendlyError } from "@/lib/chain";

export default function Home() {
  const [calls, setCalls] = useState<CallData[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useClusterNow();
  useEffect(() => {
    listCalls(getConn()).then((c) => setCalls(c.slice(0, 30))).catch((e) => setErr(friendlyError(e)));
  }, []);
  const label = (c: CallData) => {
    const o = outcomeOf(c);
    if (o === "open") return now < c.deadline ? "open" : "waiting to settle";
    return { right: "caller right", wrong: "caller wrong", unchallenged: "unchallenged, refunded", voided: "voided, refunded" }[o];
  };
  return (
    <>
      <h1>Calls with skin in the game</h1>
      <p className="sub">Call a price and lock a SOL bond. Anyone can bet with you or against you. Pyth settles it on Solana.</p>
      <Link href="/new"><button>Make a call</button></Link>
      <h2>Recent calls</h2>
      {err && <div className="msg err">{err}</div>}
      {!calls && !err && <p className="mute">Loading…</p>}
      {calls && calls.length === 0 && <p className="mute">No calls yet. Be the first.</p>}
      <div className="list">
        {calls?.map((c) => (
          <Link key={c.address.toBase58()} href={`/c/${c.address.toBase58()}`} className="item">
            <span><b>{callTitle(c)}</b><br /><span className="mute small">by {short(c.caller)} · deadline {fmtTime(c.deadline)}</span></span>
            <span style={{ textAlign: "right" }}>{label(c)}<br /><span className="mute small">{fmtSol(c.withTotal)} with · {fmtSol(c.againstTotal)} against</span></span>
          </Link>
        ))}
      </div>
    </>
  );
}
