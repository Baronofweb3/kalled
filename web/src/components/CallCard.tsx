"use client";
// The signature element: a call that reads like a public ticket. One component, used everywhere.
import Link from "next/link";
import type { ReactNode } from "react";
import { fmtSol, fmtUsd, short, type CallData, type PriceInfo } from "@/lib/chain";
import { CHIP_LABEL, STATE_LABEL, callState, distancePct, fmtPct, hms, sentenceOf, type CallState } from "@/lib/ui";
import { contested, wl, type Rec } from "@/lib/records";
import Sentence from "./Sentence";

const Check = () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>);
const Cross = () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>);

/** The verdict. Always words plus an icon; colour is only decoration. Animates once when it mounts. */
export function VerdictStamp({ state }: { state: CallState }) {
  if (state === "right") return <div className="stamp good" role="img" aria-label="Verdict: called it, the caller was right"><Check />Called it</div>;
  if (state === "wrong") return <div className="stamp bad" role="img" aria-label="Verdict: kalled out, the caller was wrong"><Cross />Kalled out</div>;
  if (state === "unchallenged" || state === "voided")
    return <div className="stamp neutral" role="img" aria-label="No contest: refunded, not counted on the record">{state === "voided" ? "Voided" : "No contest"}</div>;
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
  const settled = state === "right" || state === "wrong" || state === "unchallenged" || state === "voided";
  const shown = settled && call.settlePrice > 0n ? call.settlePrice : price?.scaled;
  const dist = shown !== undefined ? distancePct(shown, call.target) : null;
  const priceText = shown !== undefined ? fmtUsd(shown) : "…";
  // "needs to be above/below" vs where the price is now
  const onSide = dist === null ? null : call.above ? dist > 0 : dist < 0;

  const inner = (
    <>
      <Sentence call={call} now={now} />
      <span className="by">by {s.by}</span>
    </>
  );

  const body = (
    <>
      <div className="row1">
        <WhoChip caller={call.caller.toBase58()} rec={rec} link={!href && !plain} />
        <span className={`state ${state === "open" ? "open" : ""}`}>{CHIP_LABEL[state]}{state === "open" ? <span className="num"> · {hms(call.deadline - now)}</span> : null}</span>
      </div>

      <H className="sentence">
        {href ? <Link className="stretch" href={href}>{inner}</Link> : inner}
      </H>

      <div className="perf" aria-hidden="true" />

      <div className="facts">
        <div>
          <div className="k">{settled ? "Settled price" : "Price now"}</div>
          <div className="v"><span key={priceText} className={price || settled ? "ticking" : undefined}>{priceText}</span></div>
          <div className="sub2">{dist === null ? "reading Pyth…" : `${fmtPct(dist)} ${dist >= 0 ? "above" : "below"} target`}</div>
        </div>
        <div>
          <div className="k">Bond</div>
          <div className="v">{fmtSol(call.bond)} <span className="mute" style={{ fontSize: "0.7em" }}>SOL</span></div>
          <div className="sub2">locked by the caller</div>
        </div>
        <div>
          <div className="k">{settled ? "Result" : "Right if"}</div>
          <div className="v" style={{ fontSize: compact ? 14 : 16 }}>
            {settled ? STATE_LABEL[state] : onSide === null ? "…" : onSide ? "on track" : "needs to move"}
          </div>
          <div className="sub2">{call.above ? "price above" : "price below"} {fmtUsd(call.target)}</div>
        </div>
      </div>

      <PoolBar withTotal={call.withTotal} againstTotal={call.againstTotal} />

      <div className={`foot${settled ? " has-stamp" : ""}`}>
        {state === "open" ? (
          <div className="count" aria-live="off"><small>Closes in</small>{hms(call.deadline - now)}</div>
        ) : settled ? (
          <div className="mute small">{state === "right" || state === "wrong" ? "Contested: counts on the caller's record." : "Nobody bet against: refunded, not counted."}</div>
        ) : (
          <div className="mute small">{state === "voidable" ? "Nobody settled within 24 hours." : "Deadline passed."}</div>
        )}
        {children}
        {settled && <VerdictStamp state={state} />}
      </div>
    </>
  );

  const label = `${s.asset} ${s.dir} ${s.target} by ${s.by}. ${STATE_LABEL[state]}.`;
  return (
    <article className={`ticket${compact ? " compact" : ""}${href ? " linked" : ""}`} aria-label={label}>{body}</article>
  );
}
