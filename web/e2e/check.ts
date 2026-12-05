// Checks the web app's library against the REAL devnet program: decoders on a live call, and every
// instruction builder through a no-signature simulation (spends nothing). Run: tsx e2e/check.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Connection, Keypair, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const conn = new Connection(K.RPC_URL, "confirmed");
const caller = load("deploy-keypair.json"), bettor = load("demo-bettor.json");
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };

async function sim(ix: TransactionInstruction, payer = caller.publicKey) {
  const { blockhash } = await conn.getLatestBlockhash();
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message();
  const r = await conn.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true });
  return { err: r.value.err, text: K.friendlyError({ logs: r.value.logs, message: JSON.stringify(r.value.err) }), logs: r.value.logs ?? [] };
}

async function main() {
  // ---- decoders on the call made by scripts/e2e-devnet.ts (call #0 of the deploy wallet) ----
  const addr = K.callPda(caller.publicKey, 0n);
  const call = await K.fetchCall(conn, addr);
  ok(!!call, "live call #0 decodes");
  if (!call) return;
  ok(call.caller.equals(caller.publicKey) && call.id === 0n, "caller and id");
  ok(call.asset === 0 && call.above === true, "asset SOL, direction above");
  ok(call.bond === 100_000_000n && call.againstTotal === 50_000_000n && call.withTotal === 100_000_000n, "bond 0.1, against 0.05, with 0.1");
  ok(call.fee === 1_000_000n, "fee 1,000,000 lamports (2% of 0.05 SOL)");
  ok(call.settlePrice > 1_000_000_000n && call.settleTime >= call.deadline && call.settleTime <= call.deadline + 300, "settle price and time inside the window");
  ok(K.outcomeOf(call) === "right", "outcome: contested and right");
  const cp = await K.fetchPosition(conn, addr, caller.publicKey), bp = await K.fetchPosition(conn, addr, bettor.publicKey);
  ok(!!cp && cp.amount === 100_000_000n && cp.claimed, "caller position decodes: 0.1 SOL, claimed");
  ok(!!bp && bp.amount === 50_000_000n && bp.side === K.Side.Against, "bettor position decodes: 0.05 SOL against");
  ok(K.payoutFor(call, cp!) === 0n, "claimed position pays 0");
  const fresh = { ...cp!, claimed: false };
  ok(K.payoutFor(call, fresh) === 150_000_000n, "payout maths: unclaimed caller position would get 0.15 SOL");
  ok(K.payoutFor(call, { ...bp!, claimed: false }) === 0n, "losing side gets 0");
  ok((await K.nextCallId(conn, caller.publicKey)) >= 1n, "next call id read from the record account");
  const all = await K.listCalls(conn);
  ok(all.some((c) => c.address.equals(addr)), `listCalls finds it (${all.length} calls on devnet)`);
  const mine = await K.listCalls(conn, caller.publicKey);
  ok(mine.length >= 1 && mine.every((c) => c.caller.equals(caller.publicKey)), "listCalls filtered by caller");

  // ---- live Pyth read ----
  for (const a of [0, 1, 2]) {
    const p = await K.readPrice(conn, a).catch(() => null);
    ok(!!p && p.full && p.usd > 0, `Pyth ${K.ASSETS[a].name}/USD read from chain: ${p ? "$" + p.usd.toFixed(2) + ` (age ${Math.floor(Date.now() / 1000) - p.publishTime}s)` : "failed"}`);
  }

  // ---- every instruction through the real program, simulated ----
  const price = K.priceAccountFor(0);
  let r = await sim(K.betIx(bettor.publicKey, addr, K.Side.Against, 10_000_000n), bettor.publicKey);
  ok(!!r.err && r.text === "This call has already been settled.", `bet on a settled call -> "${r.text}"`);
  r = await sim(K.claimIx(caller.publicKey, addr));
  ok(!!r.err && r.text === "You've already claimed this.", `claim twice -> "${r.text}"`);
  r = await sim(K.settleIx(caller.publicKey, call, price));
  ok(!!r.err && r.text === "This call has already been settled.", `settle twice -> "${r.text}"`);
  r = await sim(K.voidIx(caller.publicKey, addr));
  ok(!!r.err && r.text === "This call has already been settled.", `void a settled call -> "${r.text}"`);
  const id = await K.nextCallId(conn, caller.publicKey);
  const dl = Math.floor(Date.now() / 1000) + 3600;
  r = await sim(K.createCallIx(caller.publicKey, id, 0, true, 5_000_000_000n, dl, 100_000_000n));
  ok(r.err === null, `create_call is accepted by the program (simulation)${r.err ? ": " + JSON.stringify(r.err) + r.logs.slice(-3).join(" | ") : ""}`);
  r = await sim(K.createCallIx(caller.publicKey, id, 0, true, 5_000_000_000n, dl, 99_999_999n));
  ok(r.text === "The bond must be at least 0.1 SOL.", `bond too small -> "${r.text}"`);
  r = await sim(K.createCallIx(caller.publicKey, id, 0, true, 5_000_000_000n, Math.floor(Date.now() / 1000) + 5, 100_000_000n));
  ok(r.text === "The deadline needs to be at least a couple of minutes from now.", `deadline too soon -> "${r.text}"`);
  r = await sim(K.createCallIx(caller.publicKey, id + 7n, 0, true, 5_000_000_000n, dl, 100_000_000n));
  ok(r.text.startsWith("Your calls changed"), `wrong call id -> "${r.text}"`);

  // ---- error mapper on non-program errors ----
  const m = K.friendlyError;
  ok(m(new Error("User rejected the request.")).startsWith("You cancelled"), "wallet rejection -> plain English");
  ok(m(new Error("failed to send transaction: Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.")).includes("faucet.solana.com"), "no SOL -> points to the faucet");
  ok(m(new Error("429 Too Many Requests")).includes("busy"), "rate limit -> plain English");
  ok(!/0x|custom program|Error Code|InstructionError/i.test(m(new Error("weird unknown thing 0x1771 InstructionError"))), "unknown error never leaks raw text");
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
