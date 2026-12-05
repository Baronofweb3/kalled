"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import CallCard from "@/components/CallCard";
import Main from "@/components/Main";
import { CardSkeleton } from "@/components/Skeleton";
import Notice, { type Note } from "@/components/Notice";
import {
  ASSETS, CREATABLE_ASSETS, MIN_BOND, Status, callPda, clusterOffsetSeconds, createCallIx, friendlyError, fmtUsd, nextCallId,
  parseDecimal, readPrice, type CallData, type PriceInfo,
} from "@/lib/chain";
import { useClusterNow } from "@/lib/hooks";
import { distancePct, fmtClockUtc, fmtPct } from "@/lib/ui";
import { getConn, useWallet } from "@/lib/wallet";

const PRESETS = [{ label: "15m", s: 15 * 60 }, { label: "1h", s: 3600 }, { label: "4h", s: 4 * 3600 }, { label: "24h", s: 24 * 3600 }] as const;
const BOND_CHIPS = ["0.1", "0.25", "0.5", "1"];
const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MIN_LEAD = 120; // the app asks for 2 minutes; the program's own minimum is 60 seconds

export default function NewCall() {
  const w = useWallet();
  const router = useRouter();
  const now = useClusterNow();

  const [asset, setAsset] = useState(0);
  const [above, setAbove] = useState(true);
  const [target, setTarget] = useState("");
  const [preset, setPreset] = useState<number | "custom">(3600);
  const [custom, setCustom] = useState(() => localInput(new Date(Date.now() + 3 * 3600_000)));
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
  const deadline = preset === "custom" ? Math.floor(new Date(custom).getTime() / 1000) : now + preset;

  const errors = useMemo(() => {
    const e: { target?: string; bond?: string; deadline?: string } = {};
    if (targetScaled === null || targetScaled === 0n) e.target = "Enter a target price above zero, like 150 or 97500.50.";
    if (bondL === null || bondL < MIN_BOND) e.bond = "The bond must be at least 0.1 SOL.";
    if (!deadline || Number.isNaN(deadline)) e.deadline = "Pick a deadline.";
    else if (now > 0 && deadline < now + MIN_LEAD) e.deadline = "The deadline needs to be at least 2 minutes from now.";
    return e;
  }, [targetScaled, bondL, deadline, now]);
  const show = touched;

  const dist = price && targetScaled ? distancePct(price.scaled, targetScaled) : null;

  // The live preview is a real Call Card, built from what is typed so far.
  const caller = w.publicKey ?? PublicKey.default;
  const preview: CallData = {
    address: PublicKey.default, caller, id: 0n, asset, above, target: targetScaled && targetScaled > 0n ? targetScaled : (price?.scaled ?? 0n),
    deadline: deadline && !Number.isNaN(deadline) ? deadline : now + 3600, bond: bondL ?? MIN_BOND, withTotal: bondL ?? MIN_BOND, againstTotal: 0n,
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
      const dl = preset === "custom" ? deadline : Math.floor(Date.now() / 1000) + off + preset;
      if (dl < Math.floor(Date.now() / 1000) + off + MIN_LEAD - 5) return setNote({ kind: "err", text: "The deadline needs to be at least 2 minutes from now." });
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
        <form className="card" onSubmit={submit} noValidate style={{ margin: 0 }}>
          <div className="sentence-form" role="group" aria-label="Your call, as a sentence">
            <label className="sr-only" htmlFor="asset">Asset</label>
            <select id="asset" value={asset} onChange={(e) => setAsset(Number(e.target.value))}>
              {ASSETS.map((a) => {
                const live = CREATABLE_ASSETS.includes(a.id);
                return <option key={a.id} value={a.id} disabled={!live}>{a.name}{live ? "" : " (coming soon)"}</option>;
              })}
            </select>{" "}
            will be{" "}
            <label className="sr-only" htmlFor="dir">Direction</label>
            <select id="dir" value={above ? "above" : "below"} onChange={(e) => setAbove(e.target.value === "above")}>
              <option value="above">above</option><option value="below">below</option>
            </select>{" "}
            <span className="mute">$</span>
            <label className="sr-only" htmlFor="target">Target price in US dollars</label>
            <input id="target" className="num" inputMode="decimal" placeholder={price ? price.usd.toFixed(2) : "150"} value={target}
              onChange={(e) => setTarget(e.target.value)} aria-invalid={show && !!errors.target} aria-describedby="target-err" />{" "}
            by <span className="by num" style={{ fontFamily: "var(--mono)" }}>{now > 0 && deadline && !Number.isNaN(deadline) ? fmtClockUtc(deadline, now) : "pick a time"}</span>
          </div>
          <div id="target-err" aria-live="polite">{show && errors.target && <div className="err-text">{errors.target}</div>}</div>

          <div className="pricebox" style={{ margin: "10px 0 4px" }} aria-live="off">
            <span className="mute small">{ASSETS[asset].name} now</span>
            <b className="num">{price ? fmtUsd(price.scaled) : "…"}</b>
            {dist !== null && <span className="num small mute">your target is {fmtPct(dist)} {dist >= 0 ? "below" : "above"} the price</span>}
          </div>

          <div className="field">
            <div className="label" id="when-label">Deadline</div>
            <div className="chips" role="group" aria-labelledby="when-label">
              {PRESETS.map((p) => <button type="button" key={p.s} className="chip" aria-pressed={preset === p.s} onClick={() => setPreset(p.s)}>{p.label}</button>)}
              <button type="button" className="chip" aria-pressed={preset === "custom"} onClick={() => setPreset("custom")}>Custom</button>
            </div>
            {preset === "custom" && (
              <div style={{ marginTop: 10 }}>
                <label htmlFor="when" className="sr-only">Custom deadline, your local time</label>
                <input id="when" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={show && !!errors.deadline} />
              </div>
            )}
            {show && errors.deadline && <div className="err-text" role="alert">{errors.deadline}</div>}
            <p className="small mute" style={{ margin: "8px 0 0" }}>Anyone can settle after the deadline with the Pyth price published in the 5 minutes that follow.</p>
          </div>

          <div className="field">
            <label htmlFor="bond">Bond (SOL, minimum 0.1)</label>
            <input id="bond" className="num" inputMode="decimal" value={bond} onChange={(e) => setBond(e.target.value)} aria-invalid={show && !!errors.bond} />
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
