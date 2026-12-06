// Checks the web app's library against the REAL devnet program: decoders on a live call, and every
// instruction builder through a no-signature simulation (spends nothing). Run: tsx e2e/check.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Connection, Keypair, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import * as K from "../src/lib/chain";
import { previewPayout } from "../src/lib/preview";
import { buildRecords, leaderboard, winRate, wl } from "../src/lib/records";
import { cleanPrice, formatPrice } from "../src/components/ui/PriceInput";
import { dirColor, tokens, tokensCss } from "../src/lib/tokens";
import { callState, distancePct, fmtClockUtc, hms, sentenceText } from "../src/lib/ui";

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


  // ---- redesign logic: payout preview against HAND-WORKED numbers (not by calling payoutFor) ----
  const base: K.CallData = { ...call, status: K.Status.Open, withTotal: 100_000_000n, againstTotal: 50_000_000n, fee: 0n, settlePrice: 0n, settleTime: 0, deadline: 2_000_000_000 };
  let pv = previewPayout(base, K.Side.Against, 50_000_000n, false);
  // against pool becomes 0.10; stake 0.05; wins bond+with 0.10 pro rata 0.05/0.10 -> 0.05 + 0.05 = 0.10
  ok(pv?.payout === 100_000_000n && !pv.stakeBackOnly, "preview: against bettor adding 0.05 gets 0.10 back if right");
  pv = previewPayout(base, K.Side.With, 50_000_000n, false);
  // with pool 0.15; fee 2% of 0.05 = 0.001; distributable 0.049; 0.05 + 0.049*0.05/0.15 = 0.05 + 0.016333333
  ok(pv?.payout === 66_333_333n, `preview: with bettor adding 0.05 gets 0.066333333 if right (got ${pv?.payout})`);
  pv = previewPayout({ ...base, againstTotal: 0n }, K.Side.With, 50_000_000n, false);
  ok(pv?.payout === 50_000_000n && pv.stakeBackOnly, "preview: nobody against -> stake back only");
  pv = previewPayout(base, K.Side.With, 50_000_000n, true, 100_000_000n);
  // caller adds 0.05 to the 0.10 bond: stake 0.15, with 0.15, fee 0.001 -> 0.15 + 0.049 + 0.001 = 0.20
  ok(pv?.payout === 200_000_000n, `preview: caller adding to own bond includes the fee (got ${pv?.payout})`);
  ok(previewPayout(base, K.Side.With, 0n, false) === null, "preview: zero amount -> nothing to show");

  // ---- call state machine ----
  const D = 1_000_000;
  const win = (t: number) => ({ full: true, publishTime: t } as unknown as K.PriceInfo);
  const open = { ...base, deadline: D };
  ok(callState(open, D - 1, null) === "open", "state: before deadline -> open");
  ok(callState(open, D + 5, null) === "waiting", "state: after deadline, no price -> waiting");
  ok(callState(open, D + 5, win(D - 3)) === "waiting", "state: price published before the deadline is not usable -> waiting");
  ok(callState(open, D + 5, win(D + 4)) === "ready", "state: valid price in window -> ready to settle");
  ok(callState(open, D + 400, win(D + 301)) === "missed", "state: price moved past the window -> missed");
  ok(callState(open, D + 86_400, win(D + 900)) === "voidable", "state: 24h after the deadline -> voidable");
  ok(callState({ ...open, status: K.Status.WithWon }, D + 9, null) === "right" && callState({ ...open, status: K.Status.AgainstWon }, D + 9, null) === "wrong", "state: settled contested -> right / wrong");
  ok(callState({ ...open, status: K.Status.WithWon, againstTotal: 0n }, D + 9, null) === "unchallenged", "state: right but nobody against -> unchallenged");
  ok(callState({ ...open, status: K.Status.Refund, againstTotal: 0n }, D + 9, null) === "unchallenged", "state: refund with nobody against -> unchallenged");

  // ---- records and leaderboard: contested only; >= 3 contested to rank ----
  const mk = (caller: any, status: number, against: bigint, t: number): K.CallData => ({ ...base, caller, address: new (call.caller.constructor as any)(Keypair.generate().publicKey.toBytes()), status, againstTotal: against, settleTime: t, deadline: t });
  const A = Keypair.generate().publicKey, B = Keypair.generate().publicKey;
  const calls = [
    mk(A, K.Status.WithWon, 10n, 1), mk(A, K.Status.WithWon, 10n, 2), mk(A, K.Status.AgainstWon, 10n, 3), mk(A, K.Status.WithWon, 10n, 4), // A: 3W 1L contested
    mk(A, K.Status.Refund, 0n, 5), mk(A, K.Status.WithWon, 0n, 6), mk(A, K.Status.Open, 0n, 7),                                        // A: 2 unchallenged, 1 open (not counted)
    mk(B, K.Status.WithWon, 10n, 1), mk(B, K.Status.WithWon, 10n, 2),                                                                  // B: 2W only (below 3)
  ];
  const recs = buildRecords(calls);
  const ra = recs.get(A.toBase58())!, rb = recs.get(B.toBase58())!;
  ok(wl(ra) === "3W–1L" && ra.uncontested.length === 2 && ra.open.length === 1 && ra.total === 7, `records: A is 3W–1L; 2 unchallenged and 1 open are not counted (${wl(ra)})`);
  ok(ra.bondLost === base.bond, "records: bond lost counts only contested losses");
  ok(winRate(ra) === 0.75 && winRate(rb) === 1, "records: win rate = wins / contested");
  const board = leaderboard(recs);
  ok(board.length === 1 && board[0].caller === A.toBase58(), "leaderboard: needs 3 contested calls (B has 2, so only A ranks)");
  ok(ra.results.map((r) => r.win).join() === "true,true,false,true", "records: results are ordered oldest to newest");

  // ---- display helpers ----
  ok(hms(7384) === "2:03:04" && hms(59) === "0:59" && hms(90_061) === "1d 01:01:01" && hms(-5) === "0:00", "countdown formatting");
  ok(fmtClockUtc(1_796_000_000 + 0) .endsWith("UTC"), "clock text ends in UTC");
  ok(Math.abs(distancePct(5_483_000_000n, 4_850_000_000n) - 13.05) < 0.01, "distance to target in percent");
  ok(sentenceText(call, call.deadline).startsWith("SOL above $"), "call sentence reads as one line");
  ok(K.CREATABLE_ASSETS.join() === "0,1", "only SOL and BTC can be created");


  // ---- price field: thousands separators, one dot, no leading zeros, 8 decimals max ----
  ok(formatPrice("1234567.891") === "1,234,567.891" && formatPrice("97500.5") === "97,500.5" && formatPrice("999") === "999" && formatPrice("") === "", "price field formats thousands separators");
  ok(cleanPrice("$1,2a3.4.5") === "123.45" && cleanPrice("0012") === "12" && cleanPrice("0.123456789") === "0.12345678" && cleanPrice("97,500.50") === "97500.50", "price field cleans typed text");
  ok(K.parseDecimal(cleanPrice("97,500.50"), 8) === 9_750_050_000_000n, "formatted price parses to the exact 8-decimal integer");

  // ---- one token file: colours and the colour rule ----
  ok(dirColor(true) === tokens.color.green && dirColor(false) === tokens.color.purpleText, "colour rule: above = green, below = purple");
  ok(tokensCss().includes("--green:#14F195") && tokensCss().includes("--r-control:12px"), "CSS variables are generated from the token file");


  // ---- control borders: 3:1 against every surface a control sits on; card edges keep #24243A ----
  const lumOf = (h: string) => { const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4)); const n = parseInt(h.slice(1), 16); return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
  const ratioOf = (a: string, b: string) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const cb = tokens.color.controlBorder;
  ok([tokens.color.bg, tokens.color.surface, tokens.color.raised].every((bgc) => ratioOf(cb, bgc) >= 3), `control border ${cb} reaches 3:1 on bg, surface and raised (${[tokens.color.bg, tokens.color.surface, tokens.color.raised].map((c) => ratioOf(cb, c).toFixed(2)).join(", ")})`);
  ok(tokens.color.border === "#24243A" && tokensCss().includes("--border:#24243A") && tokensCss().includes("--control-border:" + cb), "card and section edges keep #24243A; controls use the stronger token");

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
