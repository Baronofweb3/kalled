"use client";
// The signature element: a call that reads like a public ticket. One component, used everywhere.
import Link from "next/link";
import type { ReactNode } from "react";
import { Status, fmtSol, fmtUsd, short, type CallData, type PriceInfo } from "@/lib/chain";
import { STATE_LABEL, callState, distancePct, fmtClockUtc, fmtPct, hms, isRefundable, refundFrom, sentenceOf, type CallState } from "@/lib/ui";
import { contested, wl, type Rec } from "@/lib/records";
import Figures from "./Figures";
import Sentence from "./Sentence";

const Check = () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>);
const Cross = () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>);

/** The verdict. Always words plus an icon; colour is only decoration. Animates once when it mounts. */
export function VerdictStamp({ state }: { state: CallState }) {
  if (state === "right") return <div className="stamp good" role="img" aria-label="Verdict: called it, the caller was right"><Check />Called it</div>;
  if (state === "wrong") return <div className="stamp bad" role="img" aria-label="Verdict: kalled out, the caller was wrong"><Cross />Kalled out</div>;
  if (state === "unchallenged")
    return <div className="stamp neutral" role="img" aria-label="No contest: refunded, not counted on the record">No contest</div>;
  if (state === "refunded")
    return <div className="stamp neutral" role="img" aria-label="Refunded: nobody settled in time, everyone gets their money back">Refunded</div>;
  return null;
}

export function WhoChip({ caller, rec, link = false }: { caller: string; rec?: Pick<Rec, "wins" | "losses"> | null; link?: boolean }) {
  const inner = (
    <>
      <span className="av" aria-hidden="true" />
      <span className="mono">{short(caller)}</span>
      <span className="rec">{rec && contested(rec) > 0 ? <b className="num">{wl(rec)}</b> : "new caller"}</span>
    </>
  );
  return link ? <Link href={`/u/${caller}`} className="who">{inner}</Link> : <span className="who">{inner}</span>;
}

export function PoolBar({ withTotal, againstTotal }: { withTotal: bigint; againstTotal: bigint }) {
  const total = withTotal + againstTotal;
  const againstPct = total === 0n ? 50 : Number((againstTotal * 1000n) / total) / 10;
  return (
    <div className="pool">
      <div className="lab">
        <span className="a">Against <b className="num">{fmtSol(againstTotal)}</b> SOL</span>
        <span className="w">With the caller <b className="num">{fmtSol(withTotal)}</b> SOL</span>
      </div>
      <div className={`bar${total === 0n ? " empty-pool" : ""}`} style={{ ["--split" as string]: `${againstPct}%` }} role="img"
        aria-label={`Pool split: ${fmtSol(againstTotal)} SOL against, ${fmtSol(withTotal)} SOL with the caller`} />
    </div>
  );
}

interface Props {
  call: CallData; rec?: Pick<Rec, "wins" | "losses"> | null; price?: PriceInfo | null; now: number;
  compact?: boolean; /** the call page makes the sentence its page heading */ asH1?: boolean; href?: string; /** no links inside (used for the live preview) */ plain?: boolean; /** extra content under the facts (call page uses this for the status line) */ children?: ReactNode;
}

export default function CallCard({ call, rec, price, now, compact = false, asH1 = false, href, plain = false, children }: Props) {
  const H = asH1 ? "h1" : "h2";
  const state = callState(call, now, price);
  const s = sentenceOf(call, now);
  const settledPrice = call.settlePrice > 0n && call.status !== Status.Open ? call.settlePrice : null;
  const verdict = state === "right" || state === "wrong";
  const stamped = verdict || state === "unchallenged" || state === "refunded";
  // Only an OPEN call has a live price to show; once the deadline has passed the price that mattered is the settled one.
  const shown = state === "open" ? price?.scaled : settledPrice ?? undefined;
  const dist = shown !== undefined ? distancePct(shown, call.target) : null;
  const onSide = dist === null ? null : call.above ? dist > 0 : dist < 0;
  const refundAt = fmtClockUtc(refundFrom(call), now);

  const inner = (
    <>
      <Sentence call={call} now={now} />
      <span className="by"><Figures>{`by ${s.by}`}</Figures></span>
    </>
  );

  // first fact: live price while open, the settled price once settled, otherwise when the call closed
  const first = state === "open"
    ? { k: "Price now", v: shown !== undefined ? fmtUsd(shown) : "…", sub: dist === null ? "reading Pyth…" : `${fmtPct(dist)} ${dist >= 0 ? "above" : "below"} target`, tick: !!price }
    : settledPrice !== null
      ? { k: "Settled price", v: fmtUsd(settledPrice), sub: `${fmtPct(dist ?? 0)} ${(dist ?? 0) >= 0 ? "above" : "below"} target`, tick: false }
      : { k: "Closed at", v: fmtClockUtc(call.deadline, now), sub: "deadline passed", tick: false };
  // After the deadline the third box says what became of the call in a word or two; the chip and the footer carry the full sentence.
  const SHORT: Record<CallState, string> = {
    open: "", waiting: "Waiting for price", ready: "Ready to settle", right: "Caller was right", wrong: "Caller was wrong",
    missed: "Unsettled", refunded: "Refunded", unchallenged: "Unchallenged",
  };
  const third = state === "open"
    ? { k: "Right if", v: onSide === null ? "…" : onSide ? "on track" : "needs to move", sub: `${call.above ? "price above" : "price below"} ${fmtUsd(call.target)}` }
    : { k: verdict ? "Result" : "Status", v: SHORT[state], sub: `${call.above ? "price above" : "price below"} ${fmtUsd(call.target)}` };

  const foot: Record<CallState, string> = {
    open: "",
    waiting: "Waiting for the first Pyth price after the deadline.",
    ready: "A valid Pyth price is on chain. Anyone can settle.",
    right: "Contested: counts on the caller's record.",
    wrong: "Contested: counts on the caller's record.",
    missed: isRefundable(call, now) ? "Nobody settled in time. Everyone can refund now." : `Nobody settled in time. Everyone can refund from ${refundAt}.`,
    refunded: "Nobody settled in time, so everyone got their money back.",
    unchallenged: "Nobody bet against: refunded, not counted.",
  };

  const body = (
    <>
      <div className="row1">
        <WhoChip caller={call.caller.toBase58()} rec={rec} link={!href && !plain} />
        <span className={`state ${state === "open" ? "open" : ""}`}>{STATE_LABEL[state]}{state === "open" ? <span className="num"> · {hms(call.deadline - now)}</span> : null}</span>
      </div>

      <H className="sentence">
        {href ? <Link className="stretch" href={href}>{inner}</Link> : inner}
      </H>

      <div className="perf" aria-hidden="true" />

      <div className="facts">
        <div>
          <div className="k">{first.k}</div>
          <div className="v"><span key={first.v} className={first.tick ? "ticking" : undefined}>{first.v}</span></div>
          <div className="sub2">{first.sub}</div>
        </div>
        <div>
          <div className="k">Bond</div>
          <div className="v">{fmtSol(call.bond)} <span className="mute" style={{ fontSize: "0.7em" }}>SOL</span></div>
          <div className="sub2">locked by the caller</div>
        </div>
        <div>
          <div className="k">{third.k}</div>
          <div className="v" style={{ fontSize: compact ? 14 : 16 }}>{third.v}</div>
          <div className="sub2">{third.sub}</div>
        </div>
      </div>

      <PoolBar withTotal={call.withTotal} againstTotal={call.againstTotal} />

      <div className={`foot${stamped ? " has-stamp" : ""}`}>
        {state === "open" ? (
          <div className="count" aria-live="off"><small>Closes in</small>{hms(call.deadline - now)}</div>
        ) : (
          <div className="mute small">{foot[state]}</div>
        )}
        {children}
        {stamped && <VerdictStamp state={state} />}
      </div>
    </>
  );

  const label = `${s.asset} ${s.dir} ${s.target} by ${s.by}. ${STATE_LABEL[state]}.`;
  return (
    <article className={`ticket${compact ? " compact" : ""}${href ? " linked" : ""}`} aria-label={label}>{body}</article>
  );
}
