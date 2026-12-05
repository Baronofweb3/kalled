// Retest of two UI fixes on devnet:
//  (1) after a claim the page states the exact amount: "You claimed 0.15 SOL (your 0.05 stake plus 0.1 won)"
//  (2) an error banner clears by itself when a later action succeeds or the page state refreshes.
//   BASE=http://localhost:3000 tsx e2e/ui-fixes.ts
import { readFileSync } from "node:fs";
import { createPrivateKey, sign as edSign } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { Connection, Keypair, type TransactionInstruction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

process.on("unhandledRejection", (e) => console.log("(ignored stray rejection:", String((e as any)?.message ?? e).slice(0, 80) + ")"));
const BASE = process.env.BASE ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, { commitment: "confirmed", confirmTransactionInitialTimeout: 90_000 });
const caller = load("deploy-keypair.json"), other = load("demo-bettor.json");
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 8): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
const seed = (k: Keypair) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(k.secretKey.slice(0, 32))]), format: "der", type: "pkcs8" });
async function sendWith(k: Keypair, ixs: TransactionInstruction[]) {
  for (let attempt = 1; ; attempt++) {
    const { tx, blockhash, lastValidBlockHeight } = await retry(() => K.buildTx(conn, k.publicKey, ixs));
    tx.sign(k); const raw = tx.serialize();
    try {
      const sig = await retry(() => K.sendSignedResilient(conn, raw));
      await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      return sig;
    } catch (e) { if (attempt >= 4 || !/expired|block height exceeded/i.test(String(e))) throw e; console.log("(expired without landing; resending)"); }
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
const gone = async (p: Page, t: string | RegExp, ms: number) => { try { await p.getByText(t).first().waitFor({ state: "detached", timeout: ms }); return true; } catch { return false; } };

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const b = await wallet(browser, other);
  const errs: string[] = []; b.on("pageerror", (e) => errs.push(String(e)));

  // A call that will turn out WRONG: "SOL above 110% of today's price", 0.1 SOL bond.
  const px = await retry(() => K.readPrice(conn, 0));
  const target = BigInt(Math.round(Math.ceil(px.usd * 1.1 * 100) / 100 * 1e8));
  const id = await retry(() => K.nextCallId(conn, caller.publicKey));
  const deadline = Math.floor(Date.now() / 1000) + 170;
  await sendWith(caller, [K.createCallIx(caller.publicKey, id, 0, true, target, deadline, 100_000_000n)]);
  const call = K.callPda(caller.publicKey, id);
  console.log(`call ${call.toBase58()}: SOL above ${K.fmtUsd(target)} (live ${px.usd.toFixed(2)}), bond 0.1 SOL`);

  // ---- (2a) an error banner clears when a later action succeeds ----
  await b.goto(`${BASE}/c/${call.toBase58()}`);
  await b.getByRole("button", { name: "Against", exact: true }).waitFor();
  await b.getByRole("button", { name: "Against", exact: true }).click();
  await b.locator("#amt").fill("0.0001");
  await b.getByRole("button", { name: /^Bet .*SOL against the caller$/ }).click();
  ok(await visible(b, "The smallest bet is 0.001 SOL."), "error banner appears for a bet that is too small");
  await b.locator("#amt").fill("0.05");
  await b.getByRole("button", { name: /^Bet 0\.05 SOL against the caller$/ }).click();
  ok(await visible(b, /Bet placed: 0\.05 SOL against/, 90_000), "a valid bet then succeeds");
  ok((await b.getByText("The smallest bet is 0.001 SOL.").count()) === 0, "the old error banner is gone after the successful action");

  // ---- (2b) an error banner clears when the page state refreshes ----
  await b.route(/api\.devnet\.solana\.com/, (r) => r.abort());
  ok(await visible(b, /Couldn't reach the network/, 30_000), "blocking the RPC makes a network error banner appear on refresh");
  ok((await b.locator(".sentence").count()) > 0, "the call stays on screen while the banner shows");
  await sleep(3000);
  ok(await b.getByText(/Couldn't reach the network/).count() > 0, "a fresh error is not wiped before it can be read");
  await b.unroute(/api\.devnet\.solana\.com/);
  ok(await gone(b, /Couldn't reach the network/, 60_000), "after the network is back, the next refresh clears the banner by itself");

  // ---- settle once a real Pyth price is on chain after the deadline ----
  console.log("waiting for the deadline and a valid Pyth price…");
  let settled = false;
  for (let i = 0; i < 160 && !settled; i++) {
    const now = Math.floor(Date.now() / 1000) + (await K.clusterOffsetSeconds(conn).catch(() => 0));
    if (now > deadline + 1) {
      const p = await retry(() => K.readPrice(conn, 0));
      if (p.publishTime >= deadline && p.publishTime <= deadline + 300) {
        const c = (await retry(() => K.fetchCall(conn, call)))!;
        await sendWith(caller, [K.settleIx(caller.publicKey, c, p.account)]); settled = true; break;
      }
      if (p.publishTime > deadline + 300) { console.log("feed passed the window; rerun"); break; }
    }
    await sleep(4000);
  }
  ok(settled, "call settled with a real Pyth price");
  if (!settled) { await browser.close(); process.exit(1); }
  const s = (await retry(() => K.fetchCall(conn, call)))!;
  ok(s.status === K.Status.AgainstWon, "caller was wrong, so the against bettor wins the bond");

  // ---- (1) exact claim summary ----
  await b.reload();
  ok(await visible(b, "The caller was wrong"), "result card says the caller was wrong");
  const claim = b.getByRole("button", { name: /^Claim 0\.15 SOL$/ });
  ok(await claim.waitFor({ timeout: 45_000 }).then(() => true).catch(() => false), "Claim button shows the exact payout: 0.15 SOL");
  const before = await retry(() => conn.getBalance(other.publicKey));
  await claim.click();
  const sentence = "You claimed 0.15 SOL (your 0.05 stake plus 0.1 won)";
  ok(await visible(b, sentence, 90_000), `after the claim the page says: "${sentence}"`);
  const after = await retry(() => conn.getBalance(other.publicKey));
  ok(after - before === 150_000_000 - 5_000, `wallet received exactly 0.15 SOL less the 5000-lamport fee (delta ${after - before})`);
  ok((await b.getByRole("button", { name: /^Claim/ }).count()) === 0, "claim button is gone");
  await b.reload();
  ok(await visible(b, sentence), "the same sentence is still there after a reload");

  ok(errs.length === 0, `no uncaught page errors${errs.length ? ": " + errs.slice(0, 2).join(" | ") : ""}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
