"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ASSETS, CREATABLE_ASSETS, MIN_BOND, PRICE_SCALE, LAMPORTS, callPda, clusterOffsetSeconds, createCallIx, friendlyError, nextCallId, parseDecimal } from "@/lib/chain";
import { getConn, useWallet } from "@/lib/wallet";
import Notice, { type Note } from "@/components/Notice";

const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export default function NewCall() {
  const w = useWallet(); const router = useRouter();
  const [asset, setAsset] = useState(0);
  const [above, setAbove] = useState(true);
  const [target, setTarget] = useState("");
  const [when, setWhen] = useState(() => localInput(new Date(Date.now() + 3600_000)));
  const [bond, setBond] = useState("0.1");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const quick = (mins: number) => setWhen(localInput(new Date(Date.now() + mins * 60_000)));

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setNote(null);
    const t = parseDecimal(target, 8);
    if (t === null || t === 0n) return setNote({ kind: "err", text: "Enter a target price above zero, like 150 or 97500.50." });
    const bondL = parseDecimal(bond, 9);
    if (bondL === null || bondL < MIN_BOND) return setNote({ kind: "err", text: "The bond must be at least 0.1 SOL." });
    const deadline = Math.floor(new Date(when).getTime() / 1000);
    if (!deadline) return setNote({ kind: "err", text: "Pick a deadline." });
    if (!w.publicKey) return setNote({ kind: "err", text: "Connect your Phantom wallet first." });
    setBusy(true);
    try {
      const c = getConn();
      const off = await clusterOffsetSeconds(c);
      if (deadline < Math.floor(Date.now() / 1000) + off + 120) {
        return setNote({ kind: "err", text: "The deadline needs to be at least 2 minutes from now." });
      }
      const id = await nextCallId(c, w.publicKey);
      await w.send([createCallIx(w.publicKey, id, asset, above, t * 1n, deadline, bondL)]);
      router.push(`/c/${callPda(w.publicKey, id).toBase58()}`);
    } catch (err) { setNote({ kind: "err", text: friendlyError(err) }); } finally { setBusy(false); }
  }

  return (
    <>
      <h1>Make a call</h1>
      <p className="sub">You lock a SOL bond behind your call. If you're wrong, the bond goes to the people who bet against you.</p>
      <form className="card" onSubmit={submit}>
        <label>Asset</label>
        <div className="seg">{ASSETS.map((a) => {
          const live = CREATABLE_ASSETS.includes(a.id);
          return (
            <button type="button" key={a.id} className={asset === a.id ? "on" : ""} disabled={!live}
              title={live ? undefined : "Coming soon: the ETH price feed updates too slowly to settle calls reliably yet"}
              onClick={() => setAsset(a.id)}>{a.name}{live ? "" : " (coming soon)"}</button>);
        })}</div>
        <label>Direction</label>
        <div className="seg">
          <button type="button" className={above ? "on" : ""} onClick={() => setAbove(true)}>Above</button>
          <button type="button" className={!above ? "on" : ""} onClick={() => setAbove(false)}>Below</button>
        </div>
        <div className="row">
          <div><label>Target price (USD)</label><input inputMode="decimal" placeholder="150" value={target} onChange={(e) => setTarget(e.target.value)} /></div>
          <div><label>Bond (SOL, minimum 0.1)</label><input inputMode="decimal" value={bond} onChange={(e) => setBond(e.target.value)} /></div>
        </div>
        <label>Deadline (your local time)</label>
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        <p className="small mute" style={{ margin: "6px 0 0" }}>
          Quick pick: <a href="#" onClick={(e) => { e.preventDefault(); quick(5); }}>5 min</a> · <a href="#" onClick={(e) => { e.preventDefault(); quick(60); }}>1 hour</a> · <a href="#" onClick={(e) => { e.preventDefault(); quick(1440); }}>1 day</a>.
          Anyone can settle after the deadline using the Pyth price published within 5 minutes after it.
        </p>
        <Notice note={note} />
        <p style={{ marginTop: 16 }}>
          {w.publicKey
            ? <button disabled={busy}>{busy ? "Waiting for Phantom…" : `Lock ${bond || "0"} SOL and post call`}</button>
            : <button type="button" onClick={() => w.connect().catch(() => {})}>Connect Phantom to continue</button>}
        </p>
        <p className="small mute">Target and bond are in exact amounts. If nobody bets against you, everyone is refunded and it does not count on your record.</p>
      </form>
    </>
  );
}
