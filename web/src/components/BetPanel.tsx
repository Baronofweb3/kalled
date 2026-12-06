"use client";
import { useMemo, useState } from "react";
import InputBox from "./ui/InputBox";
import Notice, { type Note } from "./Notice";
import { MIN_BET, Side, fmtSol, parseDecimal, type CallData, type PositionData } from "@/lib/chain";
import { previewPayout } from "@/lib/preview";

const CHIPS = ["0.01", "0.05", "0.1", "0.5"];

interface Props {
  call: CallData; pos: PositionData | null; isCaller: boolean; connected: boolean; busy: boolean; note: Note;
  onBet(side: number, amount: bigint): void; onConnect(): void;
}

export default function BetPanel({ call, pos, isCaller, connected, busy, note, onBet, onConnect }: Props) {
  const lockedSide = pos && pos.amount > 0n ? pos.side : null;
  const [pick, setPick] = useState<number>(Side.With);
  const [amount, setAmount] = useState("0.05");
  const [touched, setTouched] = useState(false);

  // The caller can only back their own call; someone already on a side can only add to it.
  const side = isCaller ? Side.With : lockedSide ?? pick;
  const amt = parseDecimal(amount, 9);
  const error = amt === null || amt < MIN_BET ? "The smallest bet is 0.001 SOL." : null;
  const prev = useMemo(() => (amt && amt >= MIN_BET ? previewPayout(call, side, amt, isCaller, pos?.amount ?? 0n) : null), [call, side, amt, isCaller, pos]);
  const sideName = side === Side.With ? "with the caller" : "against the caller";

  return (
    <section className="betpanel sticky" aria-label="Place a bet">
      <Notice note={note} />
      <div className="label" id="side-label">Your side</div>
      <div className="seg" role="group" aria-labelledby="side-label">
        <button type="button" className="with" aria-pressed={side === Side.With} disabled={lockedSide === Side.Against} onClick={() => setPick(Side.With)}>With the caller</button>
        <button type="button" className="against" aria-pressed={side === Side.Against} disabled={isCaller || lockedSide === Side.With} onClick={() => setPick(Side.Against)}>Against</button>
      </div>
      {isCaller && <p className="small mute" style={{ margin: "8px 0 0" }}>You made this call, so you can only add to your own side.</p>}
      {lockedSide !== null && !isCaller && <p className="small mute" style={{ margin: "8px 0 0" }}>You already hold <b className="num">{fmtSol(pos!.amount)}</b> SOL on this side. You can add more to it.</p>}

      <div className="field" style={{ marginBottom: 8 }}>
        <label htmlFor="amt">Amount (SOL)</label>
        <InputBox id="amt" suffix="SOL" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} onBlur={() => setTouched(true)}
          invalid={touched && !!error} aria-describedby="amt-err" />
        <div className="chips" style={{ marginTop: 8 }}>{CHIPS.map((c) => <button type="button" key={c} className="chip" aria-pressed={amount === c} onClick={() => { setAmount(c); setTouched(true); }}>{c}</button>)}</div>
        <div id="amt-err" aria-live="polite">{touched && error && <div className="err-text">{error}</div>}</div>
      </div>

      <div className="preview" aria-live="polite">
        {prev === null ? <span className="mute">Enter an amount to see what you could get.</span>
          : prev.stakeBackOnly ? <>Nobody is against this call yet. If that stays true you get your <b>{fmtSol(prev.payout)} SOL</b> stake back.</>
          : <>If you&apos;re right you get about <b>{fmtSol(prev.payout, 4)} SOL</b>. If you&apos;re wrong you lose {pos && pos.amount > 0n ? "your whole" : "your"} <b>{fmtSol((pos?.amount ?? 0n) + amt!)} SOL</b>{pos && pos.amount > 0n ? " position" : ""}.</>}
      </div>

      {connected
        ? <button className={`lg ${side === Side.With ? "green" : ""}`} style={{ width: "100%" }} disabled={busy}
            onClick={() => { setTouched(true); if (!error) onBet(side, amt!); }}>{busy ? "Waiting for Phantom…" : `Bet ${amt && !error ? fmtSol(amt) : ""} SOL ${sideName}`}</button>
        : <button className="lg" style={{ width: "100%" }} onClick={onConnect}>Connect Phantom to bet</button>}
    </section>
  );
}
