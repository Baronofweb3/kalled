// Full-flow test on devnet, in a real Chrome, with a stand-in for the Phantom extension.
// The stand-in exposes window.phantom.solana and signs with a local keypair; everything else
// (page code, RPC, transactions, the program, Pyth) is real. Needs `next start` running at BASE.
//   BASE=http://localhost:3000 tsx e2e/ui.ts
import { readFileSync, mkdirSync } from "node:fs";
import { createPrivateKey, sign as edSign } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const BASE = process.env.BASE ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS = process.env.SHOTS ?? join(homedir(), ".config", "kalled", "shots");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, "confirmed");
const caller = load("deploy-keypair.json"), other = load("demo-bettor.json");
mkdirSync(SHOTS, { recursive: true });

let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T = 20_000;
async function until(f: () => Promise<boolean>, ms = 30_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await f()) return true; } catch { /* page still loading */ } await sleep(500); }
  return false;
}
async function retry<X>(f: () => Promise<X>, n = 6): Promise<X> {
  for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } }
}

// ---- signing helpers (node side) ----
const seedKey = (k: Keypair) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(k.secretKey.slice(0, 32))]), format: "der", type: "pkcs8" });
const signMsg = (k: Keypair, msg: Buffer) => edSign(null, msg, seedKey(k)).toString("base64");

async function sendWith(k: Keypair, ixs: TransactionInstruction[]) {
  const { tx, blockhash, lastValidBlockHeight } = await retry(() => K.buildTx(conn, k.publicKey, ixs));
  tx.sign(k);
  const raw = tx.serialize();
  const sig = await retry(() => K.sendSignedResilient(conn, raw));
  const r = await retry(() => conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed"));
  if (r.value.err) throw new Error(JSON.stringify(r.value.err));
  return sig;
}

// ---- stand-in Phantom ----
async function newWallet(browser: any, k: Keypair): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } });
  await ctx.exposeFunction("__sign", (b64: string) => signMsg(k, Buffer.from(b64, "base64")));
  await ctx.addInitScript(`(() => {
    const pub = ${JSON.stringify(k.publicKey.toBase58())};
    const toB64 = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };
    const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    window.phantom = { solana: {
      isPhantom: true, publicKey: null,
      async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; },
      async disconnect() { this.publicKey = null; }, on() {},
      async signTransaction(tx) {
        if (window.__rejectNext) { window.__rejectNext = false; throw new Error('User rejected the request.'); }
        const sig = fromB64(await window.__sign(toB64(tx.serializeMessage())));
        tx.addSignature(tx.feePayer, sig);
        return tx;
      } } };
  })();`);
  const page = await ctx.newPage();
  page.setDefaultTimeout(T);
  return { ctx, page };
}

const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const visible = async (p: Page, text: string | RegExp, timeout = T) => { try { await p.getByText(text).first().waitFor({ timeout }); return true; } catch { return false; } };

async function main() {
  // ---------- Blink plumbing first (no browser needed) ----------
  const aj = await fetch(`${BASE}/actions.json`).then((r) => ({ s: r.status, h: r.headers, j: r.json() }));
  const ajj: any = await aj.j;
  ok(aj.s === 200 && ajj.rules?.some((x: any) => x.pathPattern === "/c/*" && x.apiPath === "/api/actions/bet/*"), "actions.json maps /c/* to the bet action");
  ok(aj.h.get("access-control-allow-origin") === "*" && (aj.h.get("x-blockchain-ids") ?? "").includes("EtWTRABZaYq6iMfeYKouRu166VU2xqa1"), "CORS and devnet blockchain id headers present");
  const pre = await fetch(`${BASE}/api/actions/bet/${K.callPda(caller.publicKey, 0n).toBase58()}`, { method: "OPTIONS" });
  ok(pre.status === 204 && (pre.headers.get("access-control-allow-methods") ?? "").includes("POST"), "OPTIONS preflight answers");
  const closed: any = await fetch(`${BASE}/api/actions/bet/${K.callPda(caller.publicKey, 0n).toBase58()}`).then((r) => r.json());
  ok(closed.disabled === true && /settled|closed/i.test(closed.error?.message ?? ""), `settled call shows a disabled action: "${closed.error?.message}"`);
  const bad = await fetch(`${BASE}/api/actions/bet/notakey`).then(async (r) => ({ s: r.status, j: await r.json() as any }));
  ok(bad.s === 404 && !!bad.j.message, `bad link -> 404 "${bad.j.message}"`);

  const px = await retry(() => K.readPrice(conn, 0));
  const targetUsd = (Math.floor(px.usd * 0.9 * 100) / 100).toFixed(2);
  console.log(`live SOL/USD ${px.usd.toFixed(2)}; test call target: above $${targetUsd}`);

  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const A = await newWallet(browser, caller); // the caller
  const B = await newWallet(browser, other);  // a bettor
  const a = A.page, b = B.page;
  const errs: string[] = [];
  for (const p of [a, b]) p.on("pageerror", (e) => errs.push(String(e)));

  // ---------- Create a call through the UI ----------
  await a.goto(`${BASE}/new`);
  await a.getByRole("button", { name: /baron|…/ }).first().waitFor().catch(() => {});
  ok(await visible(a, "Make a call"), "create page loads");
  await a.waitForFunction(() => !!document.querySelector("header button.ghost")).catch(() => {});
  ok((await a.locator("header button.ghost").count()) === 1, "wallet shows as connected in the header");

  const submit = a.getByRole("button", { name: /Lock .* SOL and post call/ });
  await submit.click();
  ok(await visible(a, "Enter a target price above zero"), "empty target -> plain-English error");
  await a.locator("#target").fill(targetUsd);
  await a.locator("#bond").fill("0.05");
  await submit.click();
  ok(await visible(a, "The bond must be at least 0.1 SOL."), "bond below 0.1 -> plain-English error");
  await a.locator("#bond").fill("0.1");
  await a.getByRole("button", { name: "Custom", exact: true }).click();
  await a.locator("#custom-amt").fill("1");
  await a.getByRole("radio", { name: "min", exact: true }).click(); // 1 minute: too soon
  await a.getByRole("button", { name: /Lock .* SOL and post call/ }).click();
  ok(await visible(a, "at least 2 minutes from now"), "deadline too soon -> plain-English error");
  const deadlineLocal = new Date(Date.now() + 6 * 60_000);
  await a.locator("#custom-amt").fill("6"); // 6 minutes from now
  await a.evaluate(() => { (window as any).__rejectNext = true; });
  await a.getByRole("button", { name: /Lock .* SOL and post call/ }).click();
  ok(await visible(a, "You cancelled this in your wallet", 60_000), "rejecting in the wallet -> plain-English message");
  await a.getByRole("button", { name: /Lock .* SOL and post call/ }).click();
  await a.waitForURL(/\/c\//, { timeout: 90_000 }).catch(async (e) => {
    console.log("create did not navigate; page says:", JSON.stringify(await a.locator(".msg").allTextContents()), "| button:", await a.locator("form button").last().textContent());
    throw e;
  });
  const callUrl = a.url();
  const callAddr = callUrl.split("/c/")[1];
  console.log("call page:", callUrl);
  ok(await a.locator(".sentence").first().waitFor().then(() => true).catch(() => false), "creating the call lands on its page");
  ok(await visible(a, "Closes in"), "countdown is shown on the card");
  ok(await visible(a, "Price now") && await until(async () => /\$\d/.test((await a.locator(".facts .v").first().textContent()) ?? "")), "live Pyth price shown on the card");
  await a.screenshot({ path: join(SHOTS, "1-call-open.png") });
  const against = a.getByRole("button", { name: "Against", exact: true });
  ok(await against.isDisabled(), "caller cannot pick AGAINST on their own call");
  ok((await a.getByRole("button", { name: /^Settle|^Claim|^Void/ }).count()) === 0, "no settle/claim/void buttons before the deadline");

  // ---------- A second wallet bets AGAINST through the UI ----------
  await b.goto(callUrl);
  await b.getByRole("button", { name: "Against", exact: true }).waitFor();
  await b.getByRole("button", { name: "Against", exact: true }).click();
  await b.locator("#amt").fill("0.0001");
  await b.getByRole("button", { name: /^Bet .*SOL against the caller$/ }).click();
  ok(await visible(b, "The smallest bet is 0.001 SOL."), "tiny bet -> plain-English error");
  await b.locator("#amt").fill("0.02");
  await b.getByRole("button", { name: /^Bet 0\.02 SOL against the caller$/ }).click();
  ok(await visible(b, /Bet placed: 0\.02 SOL against/, 45_000), "bet AGAINST via the UI confirms on devnet");
  ok(await until(async () => /0\.02/.test((await b.locator(".pool .a").first().textContent()) ?? "")), "against pool on the card updates to 0.02 SOL");
  const onlyAgainstB = b.getByRole("button", { name: "With the caller", exact: true });
  let locked = false;
  for (let i = 0; i < 30 && !locked; i++) { locked = await onlyAgainstB.isDisabled(); if (!locked) await sleep(1000); }
  ok(locked, "after betting against, the other side is locked for that wallet");

  // ---------- Blink: bet WITH from the action endpoint, signed and sent for real ----------
  const base = `${BASE}/api/actions/bet/${callAddr}`;
  const g: any = await fetch(base).then((r) => r.json());
  ok(g.type === "action" && g.links?.actions?.length === 3 && /^https?:\/\/.+\/api\/icon/.test(g.icon) && !g.disabled, `Blink GET returns an open action: "${g.title}"`);
  const icon = await fetch(g.icon);
  ok(icon.status === 200 && (icon.headers.get("content-type") ?? "").includes("image/png"), "Blink icon is a PNG");
  const post = (q: string, account: string | undefined) => fetch(`${base}?${q}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account }) }).then(async (r) => ({ s: r.status, j: await r.json() as any }));
  let r = await post("side=against&amount=0.01", caller.publicKey.toBase58());
  ok(r.s === 400 && r.j.message === "You can't bet against your own call.", `Blink: caller betting against own call -> "${r.j.message}"`);
  r = await post("side=with&amount=0.0001", caller.publicKey.toBase58());
  ok(r.s === 400 && r.j.message === "The smallest bet is 0.001 SOL.", `Blink: tiny bet -> "${r.j.message}"`);
  r = await post("side=with&amount=0.01", other.publicKey.toBase58());
  ok(r.s === 400 && /other side/.test(r.j.message), `Blink: wallet already against can't go with -> "${r.j.message}"`);
  r = await post("side=with&amount=0.01", undefined);
  ok(r.s === 400 && /wallet/i.test(r.j.message), `Blink: no wallet -> "${r.j.message}"`);
  r = await post("side=sideways&amount=0.01", caller.publicKey.toBase58());
  ok(r.s === 400, "Blink: bad side refused");
  r = await post("side=with&amount=0.01", caller.publicKey.toBase58());
  ok(r.s === 200 && r.j.type === "transaction" && typeof r.j.transaction === "string", `Blink POST returns a transaction: "${r.j.message}"`);
  const tx = Transaction.from(Buffer.from(r.j.transaction, "base64"));
  ok(tx.feePayer?.equals(caller.publicKey) === true, "Blink transaction has the wallet as fee payer, unsigned");
  tx.sign(caller);
  const braw = tx.serialize();
  const bsig = await retry(() => conn.sendRawTransaction(braw));
  await retry(() => conn.confirmTransaction(bsig, "confirmed"));
  const afterBlink = await retry(() => K.fetchCall(conn, new PublicKey(callAddr)));
  ok(afterBlink?.withTotal === 110_000_000n && afterBlink?.againstTotal === 20_000_000n, "Blink bet landed on devnet: with 0.11, against 0.02");

  // ---------- An unchallenged call (made from node) to check the redeployed program ----------
  const id2 = await retry(() => K.nextCallId(conn, other.publicKey));
  const dl2 = Math.floor(deadlineLocal.getTime() / 1000);
  await sendWith(other, [K.createCallIx(other.publicKey, id2, 0, true, BigInt(Math.round(Number(targetUsd) * 1e8)), dl2, 100_000_000n)]);
  const call2 = K.callPda(other.publicKey, id2);
  console.log("unchallenged call:", call2.toBase58());

  // ---------- Deadline: betting closes, settle appears only when a valid price is on chain ----------
  console.log("waiting for the deadline…");
  ok(await visible(a, /Closed, waiting for price|Ready to settle/, 420_000), "after the deadline the page leaves the betting state");
  const settleBtn = b.getByRole("button", { name: "Settle with this price" });
    await b.reload();
  let settleShown = false;
  for (let i = 0; i < 80 && !settleShown; i++) { settleShown = await settleBtn.isVisible().catch(() => false); if (!settleShown) await sleep(4000); }
  if (!settleShown) {
    // say WHY: page bug or a quiet price feed (no in-window update on chain)
    const c0 = await retry(() => K.fetchCall(conn, new PublicKey(callAddr)));
    const px = await K.readPrice(conn, 0).catch(() => null);
    const chip = ((await b.locator(".state").first().textContent().catch(() => "?")) ?? "?").trim();
    const off = px && c0 ? px.publishTime - c0.deadline : null;
    console.log(`DIAG: page chip="${chip}" | chain price publish_time is ${off === null ? "unreadable" : `${off}s from the deadline (${off >= 0 && off <= 300 ? "inside" : "OUTSIDE"} the 0..300s window)`}`);
    if (off !== null && (off < 0 || off > 300)) console.log("DIAG: the price feed did not publish inside this call's window, so no page could have settled it (feed gap, not an app bug)");
  }
  ok(settleShown, "Settle button appears once a Pyth price inside the window is on chain");
  await b.screenshot({ path: join(SHOTS, "2-settle.png") });
  ok((await b.getByRole("button", { name: /^Bet .*SOL/ }).count()) === 0, "no bet button after the deadline");
  await settleBtn.click();
  ok(await visible(b, "Settled using the Pyth price.", 45_000), "settle through the UI confirms on devnet");
  ok(await visible(b, "The caller was right"), "result: caller was right");
  ok(await visible(b, /losing side/), "the against bettor is told there is nothing to claim");
  ok((await b.getByRole("button", { name: /^Claim/ }).count()) === 0, "losing bettor sees no claim button");

  // ---------- Settle + claim the unchallenged call from node, then check the record ----------
  const p2 = await retry(() => K.readPrice(conn, 0));
  const c2 = (await retry(() => K.fetchCall(conn, call2)))!;
  if (p2.publishTime >= dl2 && p2.publishTime <= dl2 + 300) {
    await sendWith(other, [K.settleIx(other.publicKey, c2, p2.account)]);
    const s2 = (await retry(() => K.fetchCall(conn, call2)))!;
    ok(s2.status === K.Status.Refund && K.outcomeOf(s2) === "unchallenged", "unchallenged call settles as Refund on the redeployed program");
    const before = await conn.getBalance(other.publicKey);
    await sendWith(other, [K.claimIx(other.publicKey, call2)]);
    ok((await conn.getBalance(other.publicKey)) - before > 99_000_000, "bond comes back in full (minus the network fee)");
  } else console.log("SKIP unchallenged settle: feed update left the window (rerun)");

  // ---------- Caller claims through the UI ----------
  await a.reload();
  const claimBtn = a.getByRole("button", { name: /^Claim 0\.\d+ SOL/ });
  await claimBtn.waitFor({ timeout: 60_000 });
  const label = (await claimBtn.textContent()) ?? "";
  ok(label.includes("Claim 0.13 SOL"), `caller's claim shows the exact payout (0.11 stake + 0.0196 pool + 0.0004 fee = 0.13): "${label}"`);
  await a.screenshot({ path: join(SHOTS, "3-claim.png") });
  await claimBtn.click();
  ok(await visible(a, /You claimed 0\.13 SOL \(your 0\.11 stake plus 0\.02 won\)/, 45_000), "claim through the UI confirms on devnet");
  ok((await a.getByRole("button", { name: /^Claim/ }).count()) === 0, "claim button is gone after claiming");

  // ---------- Record pages ----------
  await a.goto(`${BASE}/u/${caller.publicKey.toBase58()}`);
  ok(await visible(a, "Contested wins–losses"), "record page loads");
  await until(async () => /W–/.test((await a.locator(".stat .n").first().textContent()) ?? ""), 45_000);
  const nums = await a.locator(".stat .n").allTextContents();
  console.log("caller record (W–L, win rate, bond lost):", nums.join(" | "));
  const wl = /(\d+)W–(\d+)L/.exec(nums[0] ?? "");
  ok(!!wl && Number(wl[1]) >= 2, `caller record shows contested wins: ${nums[0]}`);
  await a.screenshot({ path: join(SHOTS, "4-record.png") });
  await b.goto(`${BASE}/u/${other.publicKey.toBase58()}`);
  await b.getByText("Contested wins–losses").first().waitFor();
  await until(async () => /W–/.test((await b.locator(".stat .n").first().textContent()) ?? ""), 45_000);
  const nums2 = await b.locator(".stat .n").allTextContents();
  ok(nums2[0] === "0W–0L" || /^0W–\d+L$/.test(nums2[0] ?? ""), `unchallenged call does not count as a win: ${nums2[0]}`);
  ok(await visible(b, "Unchallenged or refunded, not counted"), "record page lists unchallenged calls separately");
  await b.goto(`${BASE}/`);
  ok(await b.locator(".sentence").first().waitFor().then(() => true).catch(() => false), "home lists calls as cards");
  await b.goto(`${BASE}/c/11111111111111111111111111111111`);
  ok(await visible(b, "Call not found"), "unknown call -> friendly not-found page");

  ok(errs.length === 0, `no uncaught page errors${errs.length ? ": " + errs.slice(0, 2).join(" | ") : ""}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
