"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  ASSETS, MIN_BET, SETTLE_WINDOW, Side, Status, VOID_AFTER, betIx, callTitle, claimIx, fetchCall, fetchPosition,
  claimSummary, fmtCountdown, fmtSol, fmtTime, payoutIgnoringClaim, solExact, fmtUsd, friendlyError, outcomeOf, parseDecimal, payoutFor, readPrice, settleIx, short,
  voidIx, type CallData, type PositionData, type PriceInfo,
} from "@/lib/chain";
import { getConn, useWallet } from "@/lib/wallet";
import { useClusterNow } from "@/lib/hooks";
import Notice, { txLink, type Note } from "@/components/Notice";

export default function CallPage() {
  const { call: param } = useParams<{ call: string }>();
  const w = useWallet();
  const now = useClusterNow();
  const address = useMemo(() => { try { return new PublicKey(param); } catch { return null; } }, [param]);

  const [call, setCall] = useState<CallData | null | undefined>(undefined); // undefined = loading, null = not found
  const [pos, setPos] = useState<PositionData | null>(null);
  const [price, setPrice] = useState<PriceInfo | null>(null);
  const [priceErr, setPriceErr] = useState(false);
  const [side, setSide] = useState<number>(Side.With);
  const [amount, setAmount] = useState("0.05");
  const [busy, setBusy] = useState(false);
  const [note, setNote0] = useState<Note>(null);
  // Every banner is timestamped so a refresh can tell a stale error from one the user hasn't read yet.
  const setNote = (n: Note) => setNote0(n ? { ...n, at: Date.now() } : null);

  const refresh = useCallback(async () => {
    if (!address) return setCall(null);
    try {
      const c = await fetchCall(getConn(), address);
      // Load the position before showing the call, so the page never shows new pools with a stale position.
      const p = c && w.publicKey ? await fetchPosition(getConn(), address, w.publicKey) : null;
      setPos(p);
      setCall(c);
      // The page loaded fine, so an old error banner no longer describes the page. Keep a fresh one for 8s so it can be read.
      setNote0((n) => (n && n.kind === "err" && Date.now() - (n.at ?? 0) > 8000 ? null : n));
      if (c) readPrice(getConn(), c.asset).then((x) => { setPrice(x); setPriceErr(false); }).catch(() => setPriceErr(true));
    } catch (e) { setNote({ kind: "err", text: friendlyError(e) }); setCall((x) => (x === undefined ? null : x)); }
  }, [address, w.publicKey]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 10_000); return () => clearInterval(t); }, [refresh]);

  // If you already hold a side, you can only add to it. The caller can only back their own call.
  useEffect(() => {
    if (!call) return;
    if (pos && pos.amount > 0n) setSide(pos.side);
    else if (w.publicKey && call.caller.equals(w.publicKey)) setSide(Side.With);
  }, [call, pos, w.publicKey]);

  async function run(fn: () => Promise<string>, okText: string) {
    setBusy(true); setNote(null);
    try { const sig = await fn(); setNote({ kind: "ok", text: okText, link: txLink(sig) }); await refresh(); }
    catch (e) { setNote({ kind: "err", text: friendlyError(e) }); }
    finally { setBusy(false); }
  }

  if (call === undefined) return <p className="mute">Loading…</p>;
  if (call === null || !address) return (<><h1>Call not found</h1><p className="sub">Check the link, or <Link href="/">see recent calls</Link>.</p>{note && <Notice note={note} />}</>);

  const isCaller = !!w.publicKey && call.caller.equals(w.publicKey);
  const open = call.status === Status.Open;
  const beforeDeadline = now < call.deadline;
  const outcome = outcomeOf(call);
  const total = call.withTotal + call.againstTotal;
  const withPct = total === 0n ? 50 : Number((call.withTotal * 100n) / total);
  const myPayout = pos && w.publicKey ? payoutFor(call, pos) : 0n;
  const priceInWindow = !!price && price.full && price.publishTime >= call.deadline && price.publishTime <= call.deadline + SETTLE_WINDOW;
  const priceMissedWindow = !!price && price.publishTime > call.deadline + SETTLE_WINDOW;
  const canSettle = open && !beforeDeadline && priceInWindow;
  const canVoid = open && now >= call.deadline + VOID_AFTER;
  const onlyWith = isCaller;
  const lockedSide = pos && pos.amount > 0n ? pos.side : null;

  async function bet() {
    const a = parseDecimal(amount, 9);
    if (a === null || a < MIN_BET) return setNote({ kind: "err", text: "The smallest bet is 0.001 SOL." });
    if (!w.publicKey) return setNote({ kind: "err", text: "Connect your Phantom wallet first." });
    await run(() => w.send([betIx(w.publicKey!, address!, side, a)]), `Bet placed: ${fmtSol(a)} SOL ${side === Side.With ? "with" : "against"} the caller.`);
  }

  const blinkUrl = typeof window === "undefined" ? "" :
    `https://dial.to/?action=${encodeURIComponent(`solana-action:${window.location.origin}/api/actions/bet/${address.toBase58()}`)}&cluster=devnet`;

  return (
    <>
      <h1>{callTitle(call)}</h1>
      <p className="sub">
        by <Link href={`/caller/${call.caller.toBase58()}`}>{short(call.caller)}</Link> · bond {fmtSol(call.bond)} SOL · deadline {fmtTime(call.deadline)}
      </p>

      {open && (
        <div className="card">
          <div className="mute small">{beforeDeadline ? "Betting closes in" : "Deadline passed"}</div>
          <div className="big">{beforeDeadline ? fmtCountdown(call.deadline - now) : "Betting is closed"}</div>
        </div>
      )}

      <div className="card">
        <div className="mute small">{ASSETS[call.asset].name}/USD right now, read from Pyth on-chain</div>
        {price ? (
          <>
            <div className="big">${price.usd.toLocaleString("en-US", { maximumFractionDigits: price.usd >= 100 ? 2 : 4 })}</div>
            <div className="mute small">updated {Math.max(0, now - price.publishTime)}s ago · ±${price.conf.toFixed(price.conf < 1 ? 4 : 2)} · target {fmtUsd(call.target)} ({call.above ? "needs to be above" : "needs to be below"})</div>
          </>
        ) : <div className="mute">{priceErr ? "Price is unavailable right now." : "Loading price…"}</div>}
      </div>

      <div className="card">
        <div className="row"><div><div className="mute small">With the caller</div><b className="good">{fmtSol(call.withTotal)} SOL</b></div>
          <div style={{ textAlign: "right" }}><div className="mute small">Against</div><b className="bad">{fmtSol(call.againstTotal)} SOL</b></div></div>
        <div className="bar"><i className="w" style={{ width: `${withPct}%` }} /><i className="a" style={{ width: `${100 - withPct}%` }} /></div>
        <div className="small mute">The caller's bond counts as a with-bet. If the caller is right, the against pool (minus a 2% caller fee) goes to the with side. If wrong, the bond and with pool go to the against side.</div>
      </div>

      {open && beforeDeadline && (
        <div className="card">
          <b>Place a bet</b>
          <label>Your side</label>
          <div className="seg">
            <button type="button" className={`with ${side === Side.With ? "on" : ""}`} disabled={lockedSide === Side.Against} onClick={() => setSide(Side.With)}>With the caller</button>
            <button type="button" className={`against ${side === Side.Against ? "on" : ""}`} disabled={onlyWith || lockedSide === Side.With} onClick={() => setSide(Side.Against)}>Against</button>
          </div>
          {onlyWith && <p className="small mute">You made this call, so you can only add to your own side.</p>}
          {lockedSide !== null && <p className="small mute">You already hold {fmtSol(pos!.amount)} SOL on this side. You can add more to it.</p>}
          <label>Amount (SOL, minimum 0.001)</label>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <p>{w.publicKey
            ? <button disabled={busy} onClick={bet}>{busy ? "Waiting for Phantom…" : "Place bet"}</button>
            : <button onClick={() => w.connect().catch(() => {})}>Connect Phantom to bet</button>}</p>
        </div>
      )}

      {open && !beforeDeadline && (
        <div className="card">
          <b>Settle</b>
          {canSettle ? (
            <>
              <p className="small mute">A Pyth price published {price!.publishTime - call.deadline}s after the deadline is on-chain ({fmtUsd(price!.scaled)}). Anyone can settle with it.</p>
              {w.publicKey ? <button disabled={busy} onClick={() => run(() => w.send([settleIx(w.publicKey!, call, price!.account)]), "Settled using the Pyth price.")}>{busy ? "Waiting for Phantom…" : "Settle with this price"}</button>
                : <button onClick={() => w.connect().catch(() => {})}>Connect Phantom to settle</button>}
            </>
          ) : priceMissedWindow ? (
            <p className="small mute">The Pyth price moved on past the 5-minute window after the deadline, so this call can't be settled with a price. If nobody can settle it, it can be voided after {fmtTime(call.deadline + VOID_AFTER)} and everyone is refunded.</p>
          ) : (
            <p className="small mute">Waiting for the next Pyth price published after the deadline. This page checks every few seconds; the feed updates about every 1 to 2 minutes.</p>
          )}
        </div>
      )}

      {canVoid && (
        <div className="card">
          <b>Void this call</b>
          <p className="small mute">Nobody settled it within 24 hours. Voiding refunds everyone in full.</p>
          {w.publicKey ? <button className="ghost" disabled={busy} onClick={() => run(() => w.send([voidIx(w.publicKey!, address!)]), "Call voided. Everyone can now claim a refund.")}>Void and refund everyone</button>
            : <button onClick={() => w.connect().catch(() => {})}>Connect Phantom</button>}
        </div>
      )}

      {!open && (
        <div className="card">
          <b>Result</b>
          {outcome === "right" && <p className="good">The caller was right. Price at the deadline: {fmtUsd(call.settlePrice)}.</p>}
          {outcome === "wrong" && <p className="bad">The caller was wrong. Price at the deadline: {fmtUsd(call.settlePrice)}. The bond and with pool go to the against side.</p>}
          {outcome === "unchallenged" && <p className="warn">Nobody bet against this call, so everyone gets their money back and it doesn't count on the caller's record.</p>}
          {outcome === "voided" && <p className="warn">This call was voided. Everyone gets their money back.</p>}
          {pos && pos.amount > 0n && (
            pos.claimed ? <p className="good">{claimSummary(pos.amount, payoutIgnoringClaim(call, pos))}.</p>
            : myPayout > 0n ? (
              <p><button disabled={busy} onClick={() => run(() => w.send([claimIx(w.publicKey!, address!)]), `${claimSummary(pos.amount, myPayout)}.`)}>{busy ? "Waiting for Phantom…" : `Claim ${solExact(myPayout)} SOL`}</button></p>
            ) : <p className="mute">Your {fmtSol(pos.amount)} SOL bet was on the losing side, so there's nothing to claim.</p>
          )}
          {!w.publicKey && <p className="small mute">Connect Phantom to see and claim your position.</p>}
        </div>
      )}

      <Notice note={note} />

      <div className="card small">
        <b>Share</b>
        <p className="mute" style={{ margin: "4px 0" }}>Post this link on X. Wallets that support Solana Actions turn it into a bet button. To try it on devnet today, open the Blink preview:</p>
        <a href={blinkUrl} target="_blank" rel="noreferrer">Open as a Blink (devnet)</a>
      </div>
    </>
  );
}
