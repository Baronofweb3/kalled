"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import CallCard from "@/components/CallCard";
import Main from "@/components/Main";
import Notice, { type Note } from "@/components/Notice";
import { CardSkeleton } from "@/components/Skeleton";
import InputBox from "@/components/ui/InputBox";
import Listbox from "@/components/ui/Listbox";
import PriceInput from "@/components/ui/PriceInput";
import Segmented, { ArrowDown, ArrowUp } from "@/components/ui/Segmented";
import {
  ASSETS, CREATABLE_ASSETS, MIN_BOND, Status, callPda, clusterOffsetSeconds, createCallIx, friendlyError, fmtUsd, nextCallId,
  parseDecimal, readPrice, type CallData, type PriceInfo,
} from "@/lib/chain";
import { useClusterNow } from "@/lib/hooks";
import { distancePct, fmtClockUtc, fmtPct } from "@/lib/ui";
import { getConn, useWallet } from "@/lib/wallet";

const PRESETS = [{ label: "15m", s: 15 * 60 }, { label: "1h", s: 3600 }, { label: "4h", s: 4 * 3600 }, { label: "24h", s: 24 * 3600 }] as const;
const UNITS = [{ value: "min", label: "min", secs: 60 }, { value: "hours", label: "hours", secs: 3600 }, { value: "days", label: "days", secs: 86400 }] as const;
type Unit = (typeof UNITS)[number]["value"];
const BOND_CHIPS = ["0.1", "0.25", "0.5", "1"];
const MIN_LEAD = 120; // the app asks for 2 minutes; the program's own minimum is 60 seconds
const MAX_LEAD = 365 * 86400;
const ASSET_INITIAL = ["S", "B", "E"];

export default function NewCall() {
  const w = useWallet();
  const router = useRouter();
  const now = useClusterNow();

  const [asset, setAsset] = useState(0);
  const [above, setAbove] = useState(true);
  const [target, setTarget] = useState("");
  const [preset, setPreset] = useState<number | "custom">(3600);
  const [cAmt, setCAmt] = useState("3");
  const [cUnit, setCUnit] = useState<Unit>("hours");
  const [bond, setBond] = useState("0.1");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [price, setPrice] = useState<PriceInfo | null>(null);

  useEffect(() => {
    setPrice(null);
    let alive = true;
    const load = () => readPrice(getConn(), asset).then((p) => alive && setPrice(p)).catch(() => alive && setPrice(null));
    load(); const t = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [asset]);

  const targetScaled = parseDecimal(target, 8);
  const bondL = parseDecimal(bond, 9);
  const amtN = /^\d+$/.test(cAmt.trim()) ? Number(cAmt.trim()) : NaN;
  const customSecs = Number.isNaN(amtN) ? NaN : amtN * UNITS.find((u) => u.value === cUnit)!.secs;
  const leadSecs = preset === "custom" ? customSecs : preset;
  const deadline = now > 0 && !Number.isNaN(leadSecs) ? now + leadSecs : 0;

  const errors = useMemo(() => {
    const e: { target?: string; bond?: string; deadline?: string } = {};
    if (targetScaled === null || targetScaled === 0n) e.target = "Enter a target price above zero, like 150 or 97,500.50.";
    if (bondL === null || bondL < MIN_BOND) e.bond = "The bond must be at least 0.1 SOL.";
    if (Number.isNaN(leadSecs)) e.deadline = "Enter how long from now, as a whole number like 90 minutes.";
    else if (leadSecs < MIN_LEAD) e.deadline = "The deadline needs to be at least 2 minutes from now.";
    else if (leadSecs > MAX_LEAD) e.deadline = "The deadline can be at most a year from now.";
    return e;
  }, [targetScaled, bondL, leadSecs]);
  const show = touched;

  const dist = price && targetScaled ? distancePct(price.scaled, targetScaled) : null;
  const tone = above ? "up" : "down";

  // The live preview is a real Call Card, built from what is typed so far.
  const preview: CallData = {
    address: PublicKey.default, caller: w.publicKey ?? PublicKey.default, id: 0n, asset, above,
    target: targetScaled && targetScaled > 0n ? targetScaled : (price?.scaled ?? 0n),
    deadline: deadline || now + 3600, bond: bondL ?? MIN_BOND, withTotal: bondL ?? MIN_BOND, againstTotal: 0n,
    status: Status.Open, fee: 0n, settlePrice: 0n, settleTime: 0,
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setNote(null); setTouched(true);
    if (errors.target || errors.bond || errors.deadline) return;
    if (!w.publicKey) return setNote({ kind: "err", text: "Connect your Phantom wallet first." });
    setBusy(true);
    try {
      const c = getConn();
      const off = await clusterOffsetSeconds(c);
      const dl = Math.floor(Date.now() / 1000) + off + leadSecs;
      const id = await nextCallId(c, w.publicKey);
      await w.send([createCallIx(w.publicKey, id, asset, above, targetScaled!, dl, bondL!)]);
      router.push(`/c/${callPda(w.publicKey, id).toBase58()}`);
    } catch (err) { setNote({ kind: "err", text: friendlyError(err) }); } finally { setBusy(false); }
  }

  return (
    <Main>
      <h1 className="page">Make a call</h1>
      <p className="sub">Say where the price will be. Lock a SOL bond behind it. If you are wrong, the bond goes to whoever bet against you.</p>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", alignItems: "start" }}>
        <form className="builder" onSubmit={submit} noValidate aria-label="Make a call">
          <div className="b-row">
            <Listbox<number> label="Asset" value={asset} onChange={setAsset}
              options={ASSETS.map((a) => ({ value: a.id, label: a.name, initial: ASSET_INITIAL[a.id], disabled: !CREATABLE_ASSETS.includes(a.id), tag: CREATABLE_ASSETS.includes(a.id) ? undefined : "soon" }))} />
            <span className="b-word">will be</span>
            <Segmented<string> label="Direction" value={above ? "above" : "below"} onChange={(v) => setAbove(v === "above")}
              options={[{ value: "above", label: "Above", tone: "up", icon: <ArrowUp /> }, { value: "below", label: "Below", tone: "down", icon: <ArrowDown /> }]} />
          </div>

          <div className="b-row" style={{ marginBottom: 6 }}>
            <label className="sr-only" htmlFor="target">Target price in US dollars</label>
            <div className="b-target">
              <PriceInput id="target" value={target} onChange={setTarget} tone={tone} invalid={show && !!errors.target} describedBy="target-err"
                placeholder={price ? price.usd.toFixed(2) : "0.00"} />
            </div>
            <button type="button" className="chip" disabled={!price} onClick={() => price && setTarget(price.usd.toFixed(2))}>Use current price</button>
          </div>
          <div id="target-err" aria-live="polite">{show && errors.target && <div className="err-text">{errors.target}</div>}</div>

          <div className="pricebox" style={{ margin: "6px 0 2px" }}>
            <span className="mute small">{ASSETS[asset].name} now</span>
            <b className="num">{price ? fmtUsd(price.scaled) : "…"}</b>
            {dist !== null && <span className="num small mute">your target is {fmtPct(dist)} {dist >= 0 ? "below" : "above"} the price</span>}
          </div>

          <div className="b-row">
            <span className="b-word">by</span>
            <span className="b-time">{deadline ? fmtClockUtc(deadline, now) : "pick a time"}</span>
          </div>

          <div className="field">
            <div className="label" id="when-label">Deadline</div>
            <div className="chips" role="group" aria-labelledby="when-label">
              {PRESETS.map((p) => <button type="button" key={p.s} className="chip" aria-pressed={preset === p.s} onClick={() => setPreset(p.s)}>{p.label}</button>)}
              <button type="button" className="chip" aria-pressed={preset === "custom"} onClick={() => setPreset("custom")}>Custom</button>
            </div>
            {preset === "custom" && (
              <div className="b-row" style={{ marginTop: 12 }}>
                <label htmlFor="custom-amt" className="sr-only">Custom deadline: how long from now</label>
                <span className="mute">In</span>
                <div style={{ width: 120 }}><InputBox id="custom-amt" inputMode="numeric" autoComplete="off" value={cAmt} invalid={show && !!errors.deadline}
                  onChange={(e) => setCAmt(e.target.value.replace(/\D/g, "").slice(0, 4))} /></div>
                <Segmented<Unit> label="Unit" value={cUnit} onChange={setCUnit} options={UNITS.map((u) => ({ value: u.value, label: u.label }))} />
              </div>
            )}
            {show && errors.deadline && <div className="err-text" role="alert">{errors.deadline}</div>}
            <p className="small mute" style={{ margin: "8px 0 0" }}>Anyone can settle after the deadline with the Pyth price published in the 5 minutes that follow.</p>
          </div>

          <div className="field">
            <label htmlFor="bond">Bond (minimum 0.1 SOL)</label>
            <InputBox id="bond" suffix="SOL" inputMode="decimal" autoComplete="off" value={bond} invalid={show && !!errors.bond} onChange={(e) => setBond(e.target.value.replace(/[^0-9.]/g, ""))} />
            <div className="chips" style={{ marginTop: 8 }}>{BOND_CHIPS.map((b) => <button type="button" key={b} className="chip" aria-pressed={bond === b} onClick={() => setBond(b)}>{b}</button>)}</div>
            {show && errors.bond && <div className="err-text" role="alert">{errors.bond}</div>}
          </div>

          <Notice note={note} />
          {w.publicKey
            ? <button className="lg" disabled={busy} style={{ width: "100%" }}>{busy ? "Waiting for Phantom…" : `Lock ${bond || "0"} SOL and post call`}</button>
            : <button type="button" className="lg" style={{ width: "100%" }} onClick={() => w.connect().catch(() => {})}>Connect Phantom to continue</button>}
          <p className="small mute" style={{ marginBottom: 0 }}>If nobody bets against you, everyone is refunded and the call does not count on your record.</p>
        </form>

        <div aria-label="Live preview of your call card">
          <div className="label">Live preview</div>
          {now > 0 ? <CallCard call={preview} now={now} price={price} rec={null} plain /> : <CardSkeleton />}
        </div>
      </div>
    </Main>
  );
}
