/**
 * End-to-end run on Solana DEVNET with REAL Pyth data:
 *   create_call -> bet AGAINST -> wait for deadline -> settle with Pyth's live SOL/USD
 *   devnet feed account -> claim.
 *
 * No Hermes API key needed: Pyth keeps sponsored price-feed accounts (owned by the Pyth
 * receiver program, verification level Full) fresh on devnet. The program checks owner,
 * feed id, verification, confidence and publish_time exactly as for any price update.
 *
 * Keys are read from files OUTSIDE the repo (default ~/.config/kalled/). Nothing is printed
 * but public keys and signatures.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KEYDIR = process.env.KALLED_KEYDIR ?? join(homedir(), ".config", "kalled");
const here = dirname(fileURLToPath(import.meta.url));
const idl = JSON.parse(readFileSync(join(here, "..", "target", "idl", "kalled.json"), "utf8"));

const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const SOL_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const [SOL_PRICE_ACCOUNT] = PublicKey.findProgramAddressSync(
  [Buffer.from([0, 0]), Buffer.from(SOL_FEED, "hex")], PUSH_ORACLE);

const log = (...a: unknown[]) => console.log(...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const link = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/** Parse a PriceUpdateV2 account (Full verification = 1 byte, Partial = 2). */
function parsePrice(data: Buffer) {
  let o = 8 + 32;
  const full = data[o] !== 0; o += full ? 1 : 2;
  const feed = data.subarray(o, o + 32).toString("hex"); o += 32;
  const price = data.readBigInt64LE(o); o += 8;
  const conf = data.readBigUInt64LE(o); o += 8;
  const expo = data.readInt32LE(o); o += 4;
  const publishTime = Number(data.readBigInt64LE(o));
  return { full, feed, price, conf, expo, publishTime, usd: Number(price) * 10 ** expo };
}

async function chainNow(c: Connection): Promise<number> {
  const slot = await c.getSlot("confirmed");
  return (await c.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const caller = load(join(KEYDIR, "deploy-keypair.json")); // devnet-only wallet
  const betPath = join(KEYDIR, "demo-bettor.json");
  if (!existsSync(betPath)) {
    writeFileSync(betPath, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  const bettor = load(betPath);
  const provider = new AnchorProvider(conn, new Wallet(caller), { commitment: "confirmed" });
  const program = new Program(idl, provider) as Program<any>;
  const pid = program.programId;
  log("program   ", pid.toBase58());
  log("caller    ", caller.publicKey.toBase58());
  log("bettor    ", bettor.publicKey.toBase58());
  log("price acct", SOL_PRICE_ACCOUNT.toBase58(), "(Pyth sponsored SOL/USD, devnet)");

  // fund the bettor if needed (0.3 SOL covers a bet, rent and fees)
  if ((await conn.getBalance(bettor.publicKey)) < 0.25 * LAMPORTS_PER_SOL) {
    const tx = new Transaction().add(SystemProgram.transfer({
      fromPubkey: caller.publicKey, toPubkey: bettor.publicKey, lamports: 0.3 * LAMPORTS_PER_SOL }));
    log("fund bettor", link(await sendAndConfirmTransaction(conn, tx, [caller])));
  }

  // the live price decides a sensible target: "SOL above 90% of today's price"
  const acct0 = await conn.getAccountInfo(SOL_PRICE_ACCOUNT);
  if (!acct0 || !acct0.owner.equals(RECEIVER)) throw new Error("price account missing or not owned by Pyth receiver");
  const p0 = parsePrice(acct0.data);
  if (!p0.full || p0.feed !== SOL_FEED) throw new Error("unexpected price account contents");
  const targetUsd = Math.floor(p0.usd * 0.9 * 100) / 100;
  const target = new BN(Math.round(targetUsd * 1e8));
  log(`live SOL/USD ${p0.usd.toFixed(4)} (published ${p0.publishTime}); calling: SOL ABOVE $${targetUsd}`);

  // ---- create_call ----
  const [recordPda] = PublicKey.findProgramAddressSync([Buffer.from("caller"), caller.publicKey.toBuffer()], pid);
  let callId = 0;
  const recInfo = await conn.getAccountInfo(recordPda);
  if (recInfo) callId = (await (program.account as any).callerRecord.fetch(recordPda)).calls.toNumber();
  const idBuf = Buffer.alloc(8); idBuf.writeBigUInt64LE(BigInt(callId));
  const [callPda] = PublicKey.findProgramAddressSync([Buffer.from("call"), caller.publicKey.toBuffer(), idBuf], pid);
  const pos = (owner: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from("pos"), callPda.toBuffer(), owner.toBuffer()], pid)[0];

  const deadline = (await chainNow(conn)) + 75;
  const bond = new BN(0.1 * LAMPORTS_PER_SOL);
  const sigCreate = await program.methods
    .createCall(new BN(callId), { sol: {} }, true, target, new BN(deadline), bond)
    .accountsPartial({ caller: caller.publicKey, callerRecord: recordPda, call: callPda,
      callerPosition: pos(caller.publicKey), systemProgram: SystemProgram.programId })
    .rpc();
  log(`create_call #${callId}, bond 0.1 SOL, deadline ${deadline}`, "\n  ", link(sigCreate));

  // ---- bet AGAINST from a different wallet ----
  const sigBet = await program.methods
    .bet({ against: {} }, new BN(0.05 * LAMPORTS_PER_SOL))
    .accountsPartial({ bettor: bettor.publicKey, call: callPda, position: pos(bettor.publicKey),
      systemProgram: SystemProgram.programId })
    .signers([bettor]).rpc();
  log("bet AGAINST 0.05 SOL", "\n  ", link(sigBet));

  // ---- wait for the deadline, then for a Pyth update published at/after it ----
  log("waiting for the deadline and a fresh Pyth update...");
  let settled = false;
  for (let i = 0; i < 90 && !settled; i++) {
    const now = await chainNow(conn);
    if (now >= deadline + 1) {
      const info = await conn.getAccountInfo(SOL_PRICE_ACCOUNT, "confirmed");
      const p = parsePrice(info!.data);
      if (p.publishTime >= deadline && p.publishTime <= deadline + 300) {
        log(`Pyth update: price $${p.usd.toFixed(4)} conf ${(Number(p.conf) * 10 ** p.expo).toFixed(4)} publish_time ${p.publishTime} (deadline+${p.publishTime - deadline}s)`);
        const sigSettle = await program.methods.settle()
          .accountsPartial({ settler: caller.publicKey, call: callPda, callerRecord: recordPda,
            priceUpdate: SOL_PRICE_ACCOUNT }).rpc();
        log("settle", "\n  ", link(sigSettle));
        settled = true;
        break;
      }
    }
    await sleep(3000);
  }
  if (!settled) throw new Error("no Pyth update landed in the settle window; rerun");

  const call = await (program.account as any).call.fetch(callPda);
  log("call status:", Object.keys(call.status)[0], "| settle_price $" + (call.settlePrice.toNumber() / 1e8).toFixed(4),
    "| fee lamports", call.fee.toString());

  // ---- claim: caller (right) is paid, the AGAINST bettor is refused ----
  const balBefore = await conn.getBalance(caller.publicKey);
  const sigClaim = await program.methods.claim()
    .accountsPartial({ owner: caller.publicKey, call: callPda, position: pos(caller.publicKey) }).rpc();
  const balAfter = await conn.getBalance(caller.publicKey);
  log("caller claim", "\n  ", link(sigClaim), "\n   net change (incl. 5000 fee):", balAfter - balBefore, "lamports");
  try {
    await program.methods.claim()
      .accountsPartial({ owner: bettor.publicKey, call: callPda, position: pos(bettor.publicKey) })
      .signers([bettor]).rpc();
    log("UNEXPECTED: losing bettor was paid");
  } catch (e: any) {
    const msg = String(e?.error?.errorMessage ?? e?.message ?? e).slice(0, 120);
    log("losing bettor claim refused as expected:", msg);
  }
  const rec = await (program.account as any).callerRecord.fetch(recordPda);
  log("caller record:", { calls: rec.calls.toString(), wins: rec.wins.toString(),
    losses: rec.losses.toString(), totalBondLost: rec.totalBondLost.toString() });
}

main().catch((e) => { console.error("FAILED:", e?.message ?? e); process.exit(1); });
