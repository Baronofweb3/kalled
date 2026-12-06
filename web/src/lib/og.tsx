// Generated share images: the Blink card (600x600) and the Open Graph / Twitter image (1200x630).
// One renderer, so they always look like the Call Card. Satori only does flexbox, so everything here is flex.
import { Connection, PublicKey } from "@solana/web3.js";
import { RPC_URL, fetchCall, fmtSol, listCalls, short, type CallData } from "./chain";
import { markDataUri } from "./brand.server";
import { buildRecords, contested, wl } from "./records";
import { dirColor, tokens } from "./tokens";
import { STATE_LABEL, callState, fmtClockUtc, sentenceOf, type CallState } from "./ui";

/** recKnown=false means the record could not be loaded in time: say nothing about it rather than guess. */
export interface ImageData { call: CallData | null; rec: { wins: number; losses: number } | null; recKnown?: boolean }

/** Load a call and its caller's record for an image. Never throws: any failure gives a generic brand card. */
const within = <X,>(p: Promise<X>, ms: number, fallback: X): Promise<X> =>
  Promise.race([p.catch(() => fallback), new Promise<X>((r) => setTimeout(() => r(fallback), ms))]);

// Last good data per call, so one slow RPC moment does not turn a share card into a generic one.
const lastGood = new Map<string, { data: ImageData; at: number }>();

export async function loadForImage(addr: string | null): Promise<ImageData> {
  if (!addr) return { call: null, rec: null };
  const hit = lastGood.get(addr);
  if (hit && Date.now() - hit.at < 20_000) return hit.data; // fresh enough: skip the RPC entirely
  try {
    const conn = new Connection(RPC_URL, "confirmed");
    const pk = new PublicKey(addr);
    let call = await within(fetchCall(conn, pk), 3500, null);
    if (!call) call = await within(fetchCall(conn, pk), 3500, null); // one retry
    if (!call) return hit?.data ?? { call: null, rec: null };
    const got = await within(listCalls(conn, call.caller).then((cs) => ({ v: buildRecords(cs).get(call!.caller.toBase58()) ?? null })), 3000, undefined);
    const data: ImageData = got === undefined ? { call, rec: hit?.data.rec ?? null, recKnown: hit?.data.recKnown ?? false } : { call, rec: got.v, recKnown: true };
    if (data.recKnown) lastGood.set(addr, { data, at: Date.now() });
    return data;
  } catch { return hit?.data ?? { call: null, rec: null }; }
}

const C = { ...tokens.color };

function timeLeft(sec: number): string {
  if (sec <= 0) return "closed";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${Math.max(1, m)}m left`;
}

const STAMP: Partial<Record<CallState, { text: string; color: string; glyph: string }>> = {
  right: { text: "CALLED IT", color: C.green, glyph: "" },
  wrong: { text: "KALLED OUT", color: C.red, glyph: "" },
  unchallenged: { text: "NO CONTEST", color: C.muted, glyph: "" },
  refunded: { text: "REFUNDED", color: C.muted, glyph: "" },
};

/** The picture. `w`/`h` pick the layout: wide (1200x630) or square (600x600). */
export async function renderCard(data: ImageData, w: number, h: number) {
  const mark = await markDataUri();
  const square = w === h;
  const k = square ? w / 700 : w / 1200; // one scale knob for every size below
  const px = (n: number) => Math.round(n * k);
  const now = Math.floor(Date.now() / 1000);
  const Mark = ({ s }: { s: number }) => mark ? <img src={mark} width={s} height={s} alt="" style={{ borderRadius: s * 0.22 }} /> : <div style={{ width: s, height: s, borderRadius: s * 0.22, background: `linear-gradient(90deg, ${C.purple}, ${C.green})`, display: "flex" }} />;

  const frame = (children: any) => (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.bg, color: C.text, padding: px(square ? 52 : 64) }}>{children}</div>
  );

  if (!data.call) {
    return frame(
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1 }}>
        <div style={{ display: "flex", alignItems: "center" }}><Mark s={px(square ? 96 : 110)} /></div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: px(square ? 76 : 92), fontWeight: 700, lineHeight: 1.05 }}>Call it. Back it.</div>
          <div style={{ display: "flex", fontSize: px(square ? 76 : 92), fontWeight: 700, lineHeight: 1.05, color: C.green }}>Get kalled out.</div>
        </div>
        <div style={{ display: "flex", fontSize: px(30), color: C.muted }}>A public on-chain record of who calls markets right, with money on it.</div>
      </div>,
    );
  }

  const c = data.call;
  const s = sentenceOf(c, now);
  const state = callState(c, now, null);
  const stamp = STAMP[state];
  const total = c.withTotal + c.againstTotal;
  const againstPct = total === 0n ? 50 : Number((c.againstTotal * 1000n) / total) / 10;
  const rec = !data.recKnown ? "" : data.rec && contested(data.rec) > 0 ? wl(data.rec) : "new caller";

  return frame(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Mark s={px(square ? 64 : 76)} />
        <div style={{ display: "flex", alignItems: "center", background: C.surface, border: `2px solid ${C.border}`, borderRadius: 999, padding: `${px(8)}px ${px(22)}px`, fontSize: px(26), color: C.text }}>
          {rec ? `${short(c.caller)}  ·  ${rec}` : short(c.caller)}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", flexWrap: "wrap", fontSize: px(square ? 84 : 92), fontWeight: 700, lineHeight: 1.08 }}>
          <div style={{ display: "flex", marginRight: px(square ? 22 : 26) }}>{s.asset}</div>
          <div style={{ display: "flex", marginRight: px(square ? 22 : 26), color: dirColor(c.above) }}>{s.dir}</div>
          <div style={{ display: "flex", color: dirColor(c.above) }}>{s.target}</div>
        </div>
        <div style={{ display: "flex", fontSize: px(square ? 40 : 38), color: C.muted, marginTop: px(8) }}>{`by ${s.by}  ·  bond ${fmtSol(c.bond)} SOL`}</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: px(26), marginBottom: px(10) }}>
          <div style={{ display: "flex", color: C.purpleText }}>{`Against ${fmtSol(c.againstTotal)} SOL`}</div>
          <div style={{ display: "flex", color: C.green }}>{`With the caller ${fmtSol(c.withTotal)} SOL`}</div>
        </div>
        <div style={{ display: "flex", position: "relative", width: "100%", height: px(24), borderRadius: 999, backgroundImage: `linear-gradient(90deg, ${C.purple}, ${C.green})` }}>
          <div style={{ position: "absolute", top: 0, bottom: 0, left: `${againstPct}%`, width: px(8), marginLeft: -px(4), background: C.bg, display: "flex" }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: px(44), minHeight: px(92) }}>
          {stamp ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexGrow: 1 }}>
              <div style={{ display: "flex", fontSize: px(28), color: C.muted }}>{square ? "" : state === "right" || state === "wrong" ? "Contested: counts on the record" : "Nobody bet against: refunded"}</div>
              <div style={{ display: "flex", alignItems: "center", transform: "rotate(-8deg)", border: `${px(6)}px solid ${stamp.color}`, borderRadius: px(16), padding: `${px(8)}px ${px(26)}px`, color: stamp.color, fontSize: px(square ? 56 : 52), fontWeight: 800, letterSpacing: px(2) }}>
                {stamp.glyph ? `${stamp.glyph}  ${stamp.text}` : stamp.text}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexGrow: 1 }}>
              <div style={{ display: "flex", fontSize: px(44), fontWeight: 700 }}>{state === "open" ? timeLeft(c.deadline - now) : STATE_LABEL[state]}</div>
              <div style={{ display: "flex", fontSize: px(28), color: C.muted }}>{state === "open" ? `closes ${fmtClockUtc(c.deadline, now)}` : "KALLED"}</div>
            </div>
          )}
        </div>
      </div>
    </div>,
  );
}
