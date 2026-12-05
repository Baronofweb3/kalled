// Screenshots of every page at desktop and 375px, with real devnet data and a stand-in wallet.
//   BASE=http://localhost:3000 tsx e2e/shots.ts
import { readFileSync, mkdirSync } from "node:fs";
import { createPrivateKey, sign as edSign } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { Connection, Keypair, type TransactionInstruction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

process.on("unhandledRejection", (e) => console.log("(stray rejection ignored)", String((e as any)?.message ?? e).slice(0, 60)));
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? join(homedir(), ".config", "kalled", "shots", "redesign"); mkdirSync(OUT, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, { commitment: "confirmed", confirmTransactionInitialTimeout: 90_000 });
const caller = load("deploy-keypair.json"), other = load("demo-bettor.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 8): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
const seed = (k: Keypair) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(k.secretKey.slice(0, 32))]), format: "der", type: "pkcs8" });
async function sendWith(k: Keypair, ixs: TransactionInstruction[]) {
  for (let a = 1; ; a++) {
    const { tx, blockhash, lastValidBlockHeight } = await retry(() => K.buildTx(conn, k.publicKey, ixs)); tx.sign(k); const raw = tx.serialize();
    try { const sig = await retry(() => K.sendSignedResilient(conn, raw)); await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed"); return sig; }
    catch (e) { if (a >= 4 || !/expired|block height/i.test(String(e))) throw e; }
  }
}
const stub = (k: Keypair) => `(() => { const pub = ${JSON.stringify(k.publicKey.toBase58())};
  window.phantom = { solana: { isPhantom: true, publicKey: null, async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; }, async disconnect() {}, on() {}, async signTransaction(t) { return t; } } }; })();`;

async function main() {
  const calls = await retry(() => K.listCalls(conn));
  const recs = new Map<string, number>();
  const pick = (f: (c: K.CallData) => boolean) => calls.find(f);
  // a live call to photograph: SOL above 98% of price, 4h, with a bet each way
  const px = await retry(() => K.readPrice(conn, 0));
  let live = pick((c) => c.status === K.Status.Open && c.deadline > Date.now() / 1000 + 600);
  if (!live) {
    const id = await retry(() => K.nextCallId(conn, caller.publicKey));
    await sendWith(caller, [K.createCallIx(caller.publicKey, id, 0, true, BigInt(Math.round(Math.floor(px.usd * 0.98 * 100) / 100 * 1e8)), Math.floor(Date.now() / 1000) + 4 * 3600, 100_000_000n)]);
    const addr = K.callPda(caller.publicKey, id);
    await sendWith(other, [K.betIx(other.publicKey, addr, K.Side.Against, 60_000_000n)]);
    live = (await retry(() => K.fetchCall(conn, addr)))!;
  }
  const right = pick((c) => K.outcomeOf(c) === "right"), wrong = pick((c) => K.outcomeOf(c) === "wrong");
  const unch = pick((c) => K.outcomeOf(c) === "unchallenged"), stuck = pick((c) => c.status === K.Status.Open && c.deadline < Date.now() / 1000 - 400);
  const A = (c?: K.CallData) => c?.address.toBase58();
  const pages: [string, string | undefined][] = [
    ["home", "/"], ["new", "/new"], ["leaderboard", "/leaderboard"],
    ["call-open", live && `/c/${A(live)}`], ["call-calledit", right && `/c/${A(right)}`], ["call-kalledout", wrong && `/c/${A(wrong)}`],
    ["call-unchallenged", unch && `/c/${A(unch)}`], ["call-waiting", stuck && `/c/${A(stuck)}`],
    ["record", `/u/${caller.publicKey.toBase58()}`], ["record-other", `/u/${other.publicKey.toBase58()}`],
  ];
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  for (const [vp, w, h, dpr] of [["desktop", 1280, 900, 1], ["mobile", 375, 812, 2]] as const) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
    await ctx.addInitScript(stub(caller));
    const page = await ctx.newPage(); page.setDefaultTimeout(30000);
    for (const [name, path] of pages) {
      if (!path) { console.log("skip (no data):", name); continue; }
      await page.goto(BASE + path);
      await page.waitForFunction(() => !document.querySelector(".skel"), null, { timeout: 45000 }).catch(() => console.log("still loading:", name));
      await sleep(900); // let the stamp animation finish
      if (vp === "mobile" && name.startsWith("call-")) await page.screenshot({ path: join(OUT, `${vp}-${name}-viewport.png`) }); // what a phone really shows, sticky panel included
      await page.addStyleTag({ content: ".betpanel.sticky{position:static !important;margin:14px 0 !important;border-radius:16px !important;box-shadow:none !important}" });
      await page.screenshot({ path: join(OUT, `${vp}-${name}.png`), fullPage: true });
      console.log("shot", vp, name);
    }
    await ctx.close();
  }
  await browser.close();
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
