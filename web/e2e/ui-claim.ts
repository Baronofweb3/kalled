// Second half of the flow: claim through the UI on an already-settled call, record pages, and the
// unchallenged-call rule on the redeployed program. Survives flaky RPC (retries; no crash on stray rejections).
//   CALL=<settled call address> BASE=http://localhost:3000 tsx e2e/ui-claim.ts
import { readFileSync, mkdirSync } from "node:fs";
import { createPrivateKey, sign as edSign } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { Connection, Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

process.on("unhandledRejection", (e) => console.log("(ignored stray rejection:", String((e as any)?.message ?? e).slice(0, 80) + ")"));
const BASE = process.env.BASE ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS = join(homedir(), ".config", "kalled", "shots"); mkdirSync(SHOTS, { recursive: true });
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, { commitment: "confirmed", confirmTransactionInitialTimeout: 90_000 });
const caller = load("deploy-keypair.json"), other = load("demo-bettor.json");
const SETTLED = new PublicKey(process.env.CALL ?? "G1JKCaWDDSB1WEVbNtGTpdWG42CuQm1yHByhDGNrwhJT");
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 8): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
const seed = (k: Keypair) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(k.secretKey.slice(0, 32))]), format: "der", type: "pkcs8" });
async function sendWith(k: Keypair, ixs: TransactionInstruction[]) {
  // An expired blockhash proves the transaction never landed, so rebuilding and resending cannot double-spend.
  for (let attempt = 1; ; attempt++) {
    const { tx, blockhash, lastValidBlockHeight } = await retry(() => K.buildTx(conn, k.publicKey, ixs));
    tx.sign(k); const raw = tx.serialize();
    try {
      const sig = await retry(() => K.sendSignedResilient(conn, raw));
      await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      return sig;
    } catch (e) {
      if (attempt >= 4 || !/expired|block height exceeded/i.test(String(e))) throw e;
      console.log("(transaction expired without landing; rebuilding and resending)");
    }
  }
}
async function wallet(browser: any, k: Keypair): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } });
  await ctx.exposeFunction("__sign", (b64: string) => edSign(null, Buffer.from(b64, "base64"), seed(k)).toString("base64"));
  await ctx.addInitScript(`(() => { const pub = ${JSON.stringify(k.publicKey.toBase58())};
    const toB64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
    const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    window.phantom = { solana: { isPhantom: true, publicKey: null,
      async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; },
      async disconnect() {}, on() {},
      async signTransaction(tx) { const sig = fromB64(await window.__sign(toB64(tx.serializeMessage()))); tx.addSignature(tx.feePayer, sig); return tx; } } }; })();`);
  const p = await ctx.newPage(); p.setDefaultTimeout(30_000); return p;
}
const visible = async (p: Page, t: string | RegExp, ms = 30_000) => { try { await p.getByText(t).first().waitFor({ timeout: ms }); return true; } catch { return false; } };

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const a = await wallet(browser, caller), b = await wallet(browser, other);
  const errs: string[] = []; for (const p of [a, b]) p.on("pageerror", (e) => errs.push(String(e)));

  // 0. start an unchallenged call now so its deadline passes while we do the rest
  const id2 = await retry(() => K.nextCallId(conn, other.publicKey));
  const dl2 = Math.floor(Date.now() / 1000) + 150;
  const px = await retry(() => K.readPrice(conn, 0));
  const tgt = BigInt(Math.round(Math.floor(px.usd * 0.9 * 100) / 100 * 1e8));
  await sendWith(other, [K.createCallIx(other.publicKey, id2, 0, true, tgt, dl2, 100_000_000n)]);
  const call2 = K.callPda(other.publicKey, id2);
  console.log("unchallenged call created:", call2.toBase58());

  // 1. UI claim on the settled call
  const before = await retry(() => K.fetchCall(conn, SETTLED));
  ok(!!before && before.status === K.Status.WithWon && before.withTotal === 110_000_000n && before.againstTotal === 20_000_000n, "settled call: with 0.11, against 0.02, caller right");
  const cpos = await retry(() => K.fetchPosition(conn, SETTLED, caller.publicKey));
  ok(!!cpos && !cpos.claimed && K.payoutFor(before!, cpos) === 130_000_000n, "library says the caller is owed exactly 0.13 SOL");
  await a.goto(`${BASE}/c/${SETTLED.toBase58()}`);
  ok(await visible(a, "The caller was right"), "call page shows the result");
  const claimBtn = a.getByRole("button", { name: /^Claim 0\.13 SOL$/ });
  ok(await claimBtn.waitFor({ timeout: 45_000 }).then(() => true).catch(() => false), "Claim button shows the exact amount: 0.13 SOL");
  await a.screenshot({ path: join(SHOTS, "3-claim.png") });
  const balBefore = await retry(() => conn.getBalance(caller.publicKey));
  await claimBtn.click();
  ok(await visible(a, /You claimed 0\.13 SOL \(your 0\.11 stake plus 0\.02 won\)/, 90_000), "claim through the UI confirms on devnet");
  const balAfter = await retry(() => conn.getBalance(caller.publicKey));
  ok(balAfter - balBefore === 130_000_000 - 5_000, `caller received 0.13 SOL less the 5000-lamport fee (delta ${balAfter - balBefore})`);
  ok((await a.getByRole("button", { name: /^Claim/ }).count()) === 0, "claim button is gone afterwards");
  await a.reload(); ok(await visible(a, /You claimed 0\.13 SOL \(your 0\.11 stake plus 0\.02 won\)/), "page remembers the position was claimed");
  await b.goto(`${BASE}/c/${SETTLED.toBase58()}`);
  ok(await visible(b, /losing side/), "losing bettor: nothing to claim, no claim button");
  ok((await b.getByRole("button", { name: /^Claim/ }).count()) === 0, "no claim button for the loser");

  // 2. record pages: only contested calls count
  await a.goto(`${BASE}/caller/${caller.publicKey.toBase58()}`);
  await a.getByText("Wins").first().waitFor();
  const mine = await retry(() => K.listCalls(conn, caller.publicKey));
  const wantWins = mine.filter((c) => K.outcomeOf(c) === "right").length, wantLoss = mine.filter((c) => K.outcomeOf(c) === "wrong").length;
  const n = await a.locator(".stat .n").allTextContents();
  ok(Number(n[0]) === wantWins && Number(n[1]) === wantLoss && wantWins >= 2, `record page: wins ${n[0]}, losses ${n[1]} (expected ${wantWins}/${wantLoss}; counts contested calls only)`);
  await a.screenshot({ path: join(SHOTS, "4-record.png") });

  // 3. the unchallenged call: settle on the redeployed program, bond back, record untouched
  console.log("waiting for the unchallenged call's deadline and a valid Pyth price…");
  let settled = false;
  for (let i = 0; i < 150 && !settled; i++) {
    const chainNow = Math.floor(Date.now() / 1000) + (await K.clusterOffsetSeconds(conn).catch(() => 0));
    if (chainNow > dl2 + 1) {
      const p = await retry(() => K.readPrice(conn, 0));
      if (p.publishTime >= dl2 && p.publishTime <= dl2 + 300) {
        const c = (await retry(() => K.fetchCall(conn, call2)))!;
        await sendWith(other, [K.settleIx(other.publicKey, c, p.account)]); settled = true; break;
      }
      if (p.publishTime > dl2 + 300) { console.log("feed passed the window before we could settle; rerun"); break; }
    }
    await sleep(4000);
  }
  ok(settled, "unchallenged call settled with a real Pyth price");
  if (settled) {
    const s = (await retry(() => K.fetchCall(conn, call2)))!;
    ok(s.status === K.Status.Refund && K.outcomeOf(s) === "unchallenged" && s.fee === 0n, "status is Refund, no fee: the redeployed program refunds unchallenged calls");
    await b.goto(`${BASE}/c/${call2.toBase58()}`);
    ok(await visible(b, /Nobody bet against this call/), "call page explains the refund in plain English");
    const claim2 = b.getByRole("button", { name: /^Claim 0\.1 SOL$/ });
    ok(await claim2.waitFor({ timeout: 45_000 }).then(() => true).catch(() => false), "bond-only claim shows 0.1 SOL");
    await claim2.click();
    ok(await visible(b, /You claimed 0\.1 SOL \(your 0\.1 stake back, nothing won\)/, 90_000), "bond refunded through the UI");
    // on-chain record untouched (new program) and the page excludes it
    const rec = await retry(() => conn.getAccountInfo(K.recordPda(other.publicKey)));
    const v = new DataView(rec!.data.buffer, rec!.data.byteOffset, rec!.data.byteLength);
    ok(v.getBigUint64(48, true) === 0n && v.getBigUint64(56, true) === 0n, "on-chain record: wins 0, losses 0 for the unchallenged call");
    await b.goto(`${BASE}/caller/${other.publicKey.toBase58()}`);
    await b.getByText("Wins").first().waitFor();
    const n2 = await b.locator(".stat .n").allTextContents();
    ok(n2[0] === "0" && n2[1] === "0", `record page for that wallet: wins ${n2[0]}, losses ${n2[1]}`);
    ok(await visible(b, /refunded without counting/), "record page says refunded calls are left out");
  }
  await b.goto(`${BASE}/`); ok(await visible(b, /SOL above \$/), "home lists recent calls");
  await b.goto(`${BASE}/c/11111111111111111111111111111111`); ok(await visible(b, "Call not found"), "unknown call -> friendly not-found page");
  ok(errs.length === 0, `no uncaught page errors${errs.length ? ": " + errs.slice(0, 2).join(" | ") : ""}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
