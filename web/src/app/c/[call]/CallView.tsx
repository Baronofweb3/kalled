"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import BetPanel from "@/components/BetPanel";
import CallCard from "@/components/CallCard";
import Main from "@/components/Main";
import Notice, { txLink, type Note } from "@/components/Notice";
import ShareBar from "@/components/ShareBar";
import { CardSkeleton } from "@/components/Skeleton";
import {
  Side, betIx, claimIx, claimSummary, fetchCall, fetchPosition, fmtSol, fmtTime, fmtUsd, friendlyError, listCalls,
  payoutFor, readPrice, settleIx, solExact, voidIx, type CallData, type PositionData, type PriceInfo,
} from "@/lib/chain";
import { useClusterNow } from "@/lib/hooks";
import { fromWireCall, fromWirePrice, type Initial } from "@/lib/wire";
import { buildRecords, type Rec } from "@/lib/records";
import { STATE_LABEL, callState, isRefundable, refundFrom, sentenceText } from "@/lib/ui";
import { getConn, useWallet } from "@/lib/wallet";

export default function CallView({ param, initial }: { param: string; initial: Initial }) {
  const w = useWallet();
  const now = useClusterNow(initial.serverNow); // starts at the server's time, so the first render matches the server HTML
  const address = useMemo(() => { try { return new PublicKey(param); } catch { return null; } }, [param]);

  const [call, setCall] = useState<CallData | null | undefined>(() => (initial.call ? fromWireCall(initial.call) : undefined)); // undefined = loading, null = not found
  const [pos, setPos] = useState<PositionData | null>(null);
  const [price, setPrice] = useState<PriceInfo | null>(() => (initial.price ? fromWirePrice(initial.price) : null));
  const [rec, setRec] = useState<Rec | null>(null);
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
      if (c) readPrice(getConn(), c.asset).then(setPrice).catch(() => setPrice(null));
    } catch (e) { setNote({ kind: "err", text: friendlyError(e) }); setCall((x) => (x === undefined ? null : x)); }
  }, [address, w.publicKey]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 10_000); return () => clearInterval(t); }, [refresh]);

  // The caller's record, for the chip on the card.
  const callerKey = call?.caller.toBase58();
  useEffect(() => {
    if (!call) return;
    listCalls(getConn(), call.caller).then((cs) => setRec(buildRecords(cs).get(call.caller.toBase58()) ?? null)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callerKey, call?.status]);

  async function run(fn: () => Promise<string>, okText: string) {
    setBusy(true); setNote(null);
    try { const sig = await fn(); setNote({ kind: "ok", text: okText, link: txLink(sig) }); await refresh(); }
    catch (e) { setNote({ kind: "err", text: friendlyError(e) }); }
    finally { setBusy(false); }
  }

  if (call === undefined) return <Main narrow><CardSkeleton /></Main>;
  if (call === null || !address) {
    return (
      <Main narrow>
        <h1 className="page">Call not found</h1>
        <p className="sub">Check the link, or look at what is live right now.</p>
        <Notice note={note} />
        <Link href="/" className="btn">See recent calls</Link>
      </Main>
    );
  }

  const state = callState(call, now, price);
  const isCaller = !!w.publicKey && call.caller.equals(w.publicKey);
  const myPayout = pos && w.publicKey ? payoutFor(call, pos) : 0n;
  const settled = state === "right" || state === "wrong" || state === "unchallenged" || state === "refunded";
  const refundable = state === "missed" && isRefundable(call, now);
  const myUnclaimed = !!pos && pos.amount > 0n && !pos.claimed;
  const connect = () => w.connect().catch(() => {});

  const placeBet = (side: number, amount: bigint) =>
    run(() => w.send([betIx(w.publicKey!, address, side, amount)]), `Bet placed: ${fmtSol(amount)} SOL ${side === Side.With ? "with" : "against"} the caller.`);

  return (
    <Main narrow>
      <CallCard call={call} now={now} price={price} rec={rec} asH1 />

      {state === "open" ? (
        <BetPanel call={call} pos={pos} isCaller={isCaller} connected={!!w.publicKey} busy={busy} note={note} onBet={placeBet} onConnect={connect} />
      ) : (
        <>
          <Notice note={note} />

          {state === "waiting" && (
            <section className="card" aria-label="Waiting for price">
              <h2>{STATE_LABEL.waiting}</h2>
              <p className="mute" style={{ marginBottom: 0 }}>Betting is over. This call settles with the first Pyth price published after the deadline. This page checks every few seconds; the feed updates about every 1 to 2 minutes.</p>
            </section>
          )}

          {state === "ready" && price && (
            <section className="card" aria-label="Ready to settle">
              <h2>Ready to settle</h2>
              <p className="mute">A Pyth price published {price.publishTime - call.deadline}s after the deadline is on-chain: <b className="num">{fmtUsd(price.scaled)}</b>. Anyone can settle with it.</p>
              {w.publicKey
                ? <button className="lg" disabled={busy} onClick={() => run(() => w.send([settleIx(w.publicKey!, call, price.account)]), "Settled using the Pyth price.")}>{busy ? "Waiting for Phantom…" : "Settle with this price"}</button>
                : <button className="lg" onClick={connect}>Connect Phantom to settle</button>}
            </section>
          )}

          {state === "missed" && (
            <section className="card" aria-label="Unsettled, price window missed">
              <h2>Unsettled, price window missed</h2>
              {refundable
                ? <p className="mute">Nobody settled in time. Everyone can refund now, and every stake comes back in full.</p>
                : <p className="mute">Nobody settled in time. Everyone can refund from <b>{fmtTime(refundFrom(call))}</b>, and every stake comes back in full.</p>}
              {refundable && (w.publicKey
                ? <button className="lg" disabled={busy} onClick={() => run(
                    () => w.send(myUnclaimed ? [voidIx(w.publicKey!, address), claimIx(w.publicKey!, address)] : [voidIx(w.publicKey!, address)]),
                    myUnclaimed ? `Refunded: your ${solExact(pos!.amount)} SOL is back in your wallet. Everyone else can refund too.` : "The refund is open. Everyone with a stake can now take it back.")}>
                    {busy ? "Waiting for Phantom…" : myUnclaimed ? `Refund ${solExact(pos!.amount)} SOL` : "Refund"}</button>
                : <button className="lg" onClick={connect}>Connect Phantom to refund</button>)}
            </section>
          )}

          {settled && (
            <section className="card" aria-label="Result">
              <h2>Result</h2>
              {state === "right" && <p>The caller was right. Price at the deadline: <b className="num">{fmtUsd(call.settlePrice)}</b>.</p>}
              {state === "wrong" && <p>The caller was wrong. Price at the deadline: <b className="num">{fmtUsd(call.settlePrice)}</b>. The bond and the with pool go to the against side.</p>}
              {state === "unchallenged" && <p>Nobody bet against this call, so everyone gets their money back and it doesn&apos;t count on the caller&apos;s record.</p>}
              {state === "refunded" && <p>Nobody settled in time, so the call was refunded. Everyone gets their money back and it doesn&apos;t count on the caller&apos;s record.</p>}

              {pos && pos.amount > 0n ? (
                pos.claimed ? <p className="good" role="status">{claimSummary(pos.amount, payoutFor(call, { ...pos, claimed: false }))}.</p>
                : myPayout > 0n ? (
                  <button className="lg green" disabled={busy} onClick={() => run(() => w.send([claimIx(w.publicKey!, address)]), `${claimSummary(pos.amount, myPayout)}.`)}>
                    {busy ? "Waiting for Phantom…" : `${state === "unchallenged" || state === "refunded" ? "Claim refund" : "Claim"} ${solExact(myPayout)} SOL`}</button>
                ) : <p className="mute">Your <b className="num">{fmtSol(pos.amount)}</b> SOL bet was on the losing side, so there&apos;s nothing to claim.</p>
              ) : w.publicKey ? <p className="mute small" style={{ marginBottom: 0 }}>You didn&apos;t have a bet on this call.</p>
                : <p className="small mute" style={{ marginBottom: 0 }}>Connect Phantom to see and claim your position.</p>}
              {!w.publicKey && <div style={{ marginTop: 10 }}><button onClick={connect}>Connect Phantom</button></div>}
            </section>
          )}
        </>
      )}

      <ShareBar address={address.toBase58()} text={`${sentenceText(call)}. Back it or fade it on KALLED (devnet):`} />
    </Main>
  );
}
