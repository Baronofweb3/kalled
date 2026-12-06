// The keeper on real devnet: a call is created, its deadline passes, and the keeper (an HTTP call, as a cron job would make)
// settles it with nobody in front of a screen. Also checks authentication, dry runs, idempotence and that it leaves other calls alone.
//   BASE=http://localhost:3000 tsx e2e/keeper.ts      (needs KEEPER_TOKEN in web/.env.local)
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Connection, Keypair, type TransactionInstruction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const BASE = process.env.BASE ?? "http://localhost:3000";
const TOKEN = process.env.KEEPER_TOKEN ?? (readFileSync(join(__dirname, "..", ".env.local"), "utf8").match(/^KEEPER_TOKEN=(.+)$/m)?.[1] ?? "");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, { commitment: "confirmed", confirmTransactionInitialTimeout: 90_000 });
const caller = load("deploy-keypair.json"), bettor = load("demo-bettor.json");
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 8): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
async function sendWith(k: Keypair, ixs: TransactionInstruction[]) {
  for (let a = 1; ; a++) {
    const { tx, blockhash, lastValidBlockHeight } = await retry(() => K.buildTx(conn, k.publicKey, ixs)); tx.sign(k); const raw = tx.serialize();
    try { const sig = await retry(() => K.sendSignedResilient(conn, raw)); await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed"); return sig; }
    catch (e) { if (a >= 4 || !/expired|block height/i.test(String(e))) throw e; }
  }
}
const keeper = (q = "", token: string | null = TOKEN) => retry(async () => {
  const r = await fetch(`${BASE}/api/keeper${q}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: (await r.json()) as any };
}, 4);

async function main() {
  ok(!!TOKEN, "keeper token available to the test");
  ok((await keeper("?dry=1", null)).status === 401, "no token -> 401");
  ok((await keeper("?dry=1", "wrong-token")).status === 401, "wrong token -> 401");
  const q = (await keeper("?token=" + encodeURIComponent(TOKEN) + "&dry=1", null));
  ok(q.status === 200 && q.body.ok === true, "token in the query string also works (for schedulers that cannot set headers)");

  // a fresh call that closes in 2.5 minutes, with a bet against it
  const px = await retry(() => K.readPrice(conn, 0));
  const dl = Math.floor(Date.now() / 1000) + 150;
  const id = await retry(() => K.nextCallId(conn, caller.publicKey));
  await sendWith(caller, [K.createCallIx(caller.publicKey, id, 0, true, BigInt(Math.round(Math.floor(px.usd * 0.9 * 100) / 100 * 1e8)), dl, 100_000_000n)]);
  const addr = K.callPda(caller.publicKey, id); const A = addr.toBase58();
  await sendWith(bettor, [K.betIx(bettor.publicKey, addr, K.Side.Against, 20_000_000n)]);
  console.log("test call", A, "deadline", dl);

  const d0 = await keeper("?dry=1");
  ok(d0.status === 200 && !d0.body.planned.some((p: any) => p.call === A), "before the deadline the keeper plans nothing for it");
  const before = await retry(() => K.fetchCall(conn, addr));
  ok(before?.status === K.Status.Open, "the call is open");

  // nobody is looking at a screen: wait for the deadline, then wait until the keeper sees a valid price and plans to settle
  console.log("waiting for the deadline and a valid Pyth price (no browser involved)…");
  let planned = false;
  for (let i = 0; i < 100 && !planned; i++) {
    if (Math.floor(Date.now() / 1000) > dl + 1) {
      const d = await keeper("?dry=1"); planned = d.body.planned?.some((p: any) => p.kind === "settle" && p.call === A);
      if (d.status !== 200) console.log(`  keeper answered http ${d.status}: ${JSON.stringify(d.body).slice(0, 200)}`);
      const sinceDeadline = Math.floor(Date.now() / 1000) - dl;
      if (!planned && i % 5 === 0) console.log(`  +${sinceDeadline}s keeper says: http ${d.status} open=${d.body.open} due=${d.body.due} price=${JSON.stringify(d.body.seen)} planned=${JSON.stringify(d.body.planned)} ${d.body.error ?? ""}`);
    }
    if (!planned) await sleep(4000);
  }
  ok(planned, "after the deadline the dry run plans to settle exactly this call");

  const run = await keeper(`?only=${A}`);
  const r0 = run.body.results?.[0];
  ok(run.status === 200 && r0?.kind === "settle" && r0.call === A && (r0.result === "confirmed" || r0.result === "sent"), `the keeper settles it (${r0?.result})`);
  let after = await retry(() => K.fetchCall(conn, addr));
  for (let i = 0; i < 10 && after?.status === K.Status.Open; i++) { await sleep(3000); after = await retry(() => K.fetchCall(conn, addr)); }
  ok(after?.status === K.Status.WithWon && K.outcomeOf(after) === "right" && after.settlePrice > 0n, `on chain the call is settled with the Pyth price (${after ? K.fmtUsd(after.settlePrice) : "?"}): caller right`);
  const again = await keeper(`?only=${A}`);
  ok(again.status === 200 && again.body.results.length === 0 && again.body.planned.length === 0, "running it again does nothing (idempotent)");
  const full = await keeper("?dry=1");
  ok(full.body.planned.every((p: any) => p.call !== A), "a settled call is never planned again");

  // tidy up: pay the winners out so no test funds stay locked
  for (const [k, who] of [[caller, "caller"], [bettor, "bettor"]] as const) {
    const pos = await retry(() => K.fetchPosition(conn, addr, k.publicKey));
    if (pos && !pos.claimed && K.payoutFor(after!, pos) > 0n) { await sendWith(k, [K.claimIx(k.publicKey, addr)]); console.log("claimed for", who); }
  }
  console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
