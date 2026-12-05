// Everything that talks to the KALLED program or to Pyth. No wallet code here, so it runs
// in the browser, in API routes (Blinks) and in Node scripts alike.
import {
  Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction,
} from "@solana/web3.js";
import idl from "../idl/kalled.json";

export const PROGRAM_ID = new PublicKey(idl.address);
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
export const CLUSTER = "devnet";
/** Solana devnet genesis-hash id, used by Blinks clients. */
export const BLOCKCHAIN_ID = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

export const LAMPORTS = 1_000_000_000n;
export const MIN_BOND = 100_000_000n;
export const MIN_BET = 1_000_000n;
export const MIN_DURATION = 60;
export const SETTLE_WINDOW = 300;
export const VOID_AFTER = 24 * 60 * 60;
export const PRICE_SCALE = 100_000_000n; // target prices: USD with 8 decimals
export const FEE_BPS_NUM = 200n; // caller fee on the losing pool (2%); mirrors the program, used only by the preview

const PYTH_PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const PYTH_RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

export const ASSETS = [
  { id: 0, name: "SOL", feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d" },
  { id: 1, name: "BTC", feed: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43" },
  { id: 2, name: "ETH", feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace" },
] as const;

/** Assets a new call can be made on. ETH stays readable (old calls) but is "coming soon" in the UI:
 *  Pyth's sponsored devnet ETH feed updated only every few minutes (282 s old at one reading), too close to the
 *  300 s settle window, so ETH calls could often not be settled. See README. */
export const CREATABLE_ASSETS: readonly number[] = [0, 1];

export const Status = { Open: 0, WithWon: 1, AgainstWon: 2, Refund: 3 } as const;
export const Side = { With: 0, Against: 1 } as const;

// ---------- byte helpers ----------
const te = new TextEncoder();
const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));
const u64le = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const i64le = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, n, true); return b; };
const concat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export const toBase64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const same = (a: Uint8Array, b: number[]) => b.every((x, i) => a[i] === x);

const ixDisc = (name: string) => Uint8Array.from((idl.instructions.find((i) => i.name === name)!).discriminator);
const acctDisc = (name: string) => (idl.accounts.find((a) => a.name === name)!).discriminator;

// ---------- account layouts (see programs/kalled/src/lib.rs) ----------
export const CALL_SIZE = 116, POSITION_SIZE = 83, RECORD_SIZE = 73;

export interface CallData {
  address: PublicKey; caller: PublicKey; id: bigint; asset: number; above: boolean;
  target: bigint; deadline: number; bond: bigint; withTotal: bigint; againstTotal: bigint;
  status: number; fee: bigint; settlePrice: bigint; settleTime: number;
}
export interface PositionData { owner: PublicKey; side: number; amount: bigint; claimed: boolean }

export function decodeCall(address: PublicKey, d: Uint8Array): CallData {
  if (d.length < CALL_SIZE || !same(d, acctDisc("Call"))) throw new Error("not a call account");
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let o = 8;
  const caller = new PublicKey(d.slice(o, o + 32)); o += 32;
  const id = v.getBigUint64(o, true); o += 8;
  const asset = d[o++]; const above = d[o++] === 1;
  const target = v.getBigUint64(o, true); o += 8;
  const deadline = Number(v.getBigInt64(o, true)); o += 8;
  const bond = v.getBigUint64(o, true); o += 8;
  const withTotal = v.getBigUint64(o, true); o += 8;
  const againstTotal = v.getBigUint64(o, true); o += 8;
  const status = d[o++];
  const fee = v.getBigUint64(o, true); o += 8;
  const settlePrice = v.getBigUint64(o, true); o += 8;
  const settleTime = Number(v.getBigInt64(o, true));
  return { address, caller, id, asset, above, target, deadline, bond, withTotal, againstTotal, status, fee, settlePrice, settleTime };
}

export function decodePosition(d: Uint8Array): PositionData {
  if (d.length < POSITION_SIZE || !same(d, acctDisc("Position"))) throw new Error("not a position account");
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return { owner: new PublicKey(d.slice(40, 72)), side: d[72], amount: v.getBigUint64(73, true), claimed: d[81] === 1 };
}

// ---------- PDAs ----------
const find = (seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const recordPda = (caller: PublicKey) => find([te.encode("caller"), caller.toBytes()]);
export const callPda = (caller: PublicKey, id: bigint) => find([te.encode("call"), caller.toBytes(), u64le(id)]);
export const positionPda = (call: PublicKey, owner: PublicKey) => find([te.encode("pos"), call.toBytes(), owner.toBytes()]);

// ---------- reads ----------
export async function fetchCall(c: Connection, address: PublicKey): Promise<CallData | null> {
  const a = await c.getAccountInfo(address, "confirmed");
  if (!a || !a.owner.equals(PROGRAM_ID)) return null;
  try { return decodeCall(address, a.data); } catch { return null; }
}
export async function fetchPosition(c: Connection, call: PublicKey, owner: PublicKey): Promise<PositionData | null> {
  const a = await c.getAccountInfo(positionPda(call, owner), "confirmed");
  return a && a.owner.equals(PROGRAM_ID) ? decodePosition(a.data) : null;
}
/** How many calls this wallet has made (the next call id). Read from the record account's `calls` field. */
export async function nextCallId(c: Connection, caller: PublicKey): Promise<bigint> {
  const a = await c.getAccountInfo(recordPda(caller), "confirmed");
  if (!a) return 0n;
  return new DataView(a.data.buffer, a.data.byteOffset, a.data.byteLength).getBigUint64(40, true);
}
export async function listCalls(c: Connection, caller?: PublicKey): Promise<CallData[]> {
  const filters: any[] = [{ dataSize: CALL_SIZE }];
  if (caller) filters.push({ memcmp: { offset: 8, bytes: caller.toBase58() } });
  const res = await c.getProgramAccounts(PROGRAM_ID, { commitment: "confirmed", filters });
  const out: CallData[] = [];
  for (const r of res) { try { out.push(decodeCall(r.pubkey, r.account.data)); } catch { /* skip */ } }
  return out.sort((a, b) => b.deadline - a.deadline);
}
/** Seconds since epoch on the cluster, to correct for a wrong local clock. */
export async function clusterOffsetSeconds(c: Connection): Promise<number> {
  try {
    const slot = await c.getSlot("confirmed");
    const t = await c.getBlockTime(slot);
    if (t) return t - Math.floor(Date.now() / 1000);
  } catch { /* fall through */ }
  return 0;
}

// ---------- Pyth (read straight from the chain: no Hermes, no API key) ----------
export interface PriceInfo { account: PublicKey; usd: number; scaled: bigint; conf: number; publishTime: number; full: boolean }
export const priceAccountFor = (asset: number) =>
  PublicKey.findProgramAddressSync([new Uint8Array([0, 0]), hex(ASSETS[asset].feed)], PYTH_PUSH_ORACLE)[0];

export async function readPrice(c: Connection, asset: number): Promise<PriceInfo> {
  const account = priceAccountFor(asset);
  const a = await c.getAccountInfo(account, "confirmed");
  if (!a || !a.owner.equals(PYTH_RECEIVER)) throw new Error("price feed unavailable");
  const d = a.data; const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let o = 40; const full = d[o] !== 0; o += full ? 1 : 2;
  const feed = Array.from(d.slice(o, o + 32)).map((x) => x.toString(16).padStart(2, "0")).join(""); o += 32;
  if (feed !== ASSETS[asset].feed) throw new Error("price feed mismatch");
  const price = v.getBigInt64(o, true); o += 8;
  const conf = v.getBigUint64(o, true); o += 8;
  const expo = v.getInt32(o, true); o += 4;
  const publishTime = Number(v.getBigInt64(o, true));
  const shift = 8 + expo;
  const scaled = shift >= 0 ? price * 10n ** BigInt(shift) : price / 10n ** BigInt(-shift);
  return { account, usd: Number(price) * 10 ** expo, scaled, conf: Number(conf) * 10 ** expo, publishTime, full };
}

// ---------- instruction builders ----------
const meta = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({ pubkey, isSigner, isWritable });

export function createCallIx(caller: PublicKey, id: bigint, asset: number, above: boolean, target: bigint, deadline: number, bond: bigint) {
  const call = callPda(caller, id);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(caller, true, true), meta(recordPda(caller), false, true), meta(call, false, true),
      meta(positionPda(call, caller), false, true), meta(SystemProgram.programId, false, false)],
    data: concat(ixDisc("create_call"), u64le(id), new Uint8Array([asset, above ? 1 : 0]), u64le(target), i64le(BigInt(deadline)), u64le(bond)) as any,
  });
}
export function betIx(bettor: PublicKey, call: PublicKey, side: number, amount: bigint) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(bettor, true, true), meta(call, false, true), meta(positionPda(call, bettor), false, true), meta(SystemProgram.programId, false, false)],
    data: concat(ixDisc("bet"), new Uint8Array([side]), u64le(amount)) as any,
  });
}
export function settleIx(settler: PublicKey, call: CallData, priceAccount: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(settler, true, false), meta(call.address, false, true), meta(recordPda(call.caller), false, true), meta(priceAccount, false, false)],
    data: ixDisc("settle") as any,
  });
}
export function claimIx(owner: PublicKey, call: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(owner, true, true), meta(call, false, true), meta(positionPda(call, owner), false, true)],
    data: ixDisc("claim") as any,
  });
}
export function voidIx(anyone: PublicKey, call: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(anyone, true, false), meta(call, false, true)],
    data: ixDisc("void_call") as any,
  });
}

/**
 * Send an already-signed transaction. Public devnet RPC nodes sometimes answer "Blockhash not found"
 * during the pre-send check for a blockhash another node just issued. That error means the transaction
 * was NOT sent, so resending the same bytes is safe. After a few tries we skip the pre-check; the
 * confirmation step still reports any real program error.
 */
export async function sendSignedResilient(c: Connection, raw: Uint8Array): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await c.sendRawTransaction(raw, attempt >= 4 ? { skipPreflight: true } : { preflightCommitment: "confirmed" });
    } catch (e) {
      const text = String((e as any)?.message ?? e) + String((e as any)?.transactionMessage ?? "");
      if (!/blockhash not found/i.test(text) || attempt >= 6) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

export async function buildTx(c: Connection, payer: PublicKey, ixs: TransactionInstruction[]) {
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight });
  tx.add(...ixs);
  return { tx, blockhash, lastValidBlockHeight };
}

// ---------- maths (mirrors the program exactly) ----------
const proRata = (pool: bigint, stake: bigint, side: bigint) => (side === 0n ? 0n : (pool * stake) / side);

/** What `claim` would pay this position right now (0 = nothing to claim). */
export function payoutFor(call: CallData, pos: PositionData): bigint {
  if (call.status === Status.Open || pos.claimed) return 0n;
  if (call.status === Status.Refund) return pos.amount;
  if (call.status === Status.WithWon) {
    if (pos.side !== Side.With) return 0n;
    let p = pos.amount + proRata(call.againstTotal - call.fee, pos.amount, call.withTotal);
    if (pos.owner.equals(call.caller)) p += call.fee;
    return p;
  }
  if (pos.side !== Side.Against) return 0n;
  return pos.amount + proRata(call.withTotal, pos.amount, call.againstTotal);
}

/** What the position was (or is) worth at settlement, ignoring whether it was already claimed. */
export const payoutIgnoringClaim = (call: CallData, pos: PositionData): bigint => payoutFor(call, { ...pos, claimed: false });

/** Exact lamport-precise SOL text, no rounding: 130_000_000n -> "0.13". */
export const solExact = (l: bigint): string => fmtSol(l, 9);

/** "You claimed 0.15 SOL (your 0.05 stake plus 0.1 won)". Exact, from the same maths the program uses. */
export function claimSummary(stake: bigint, payout: bigint): string {
  const won = payout - stake;
  return won > 0n
    ? `You claimed ${solExact(payout)} SOL (your ${solExact(stake)} stake plus ${solExact(won)} won)`
    : `You claimed ${solExact(payout)} SOL (your ${solExact(stake)} stake back, nothing won)`;
}

// ---------- formatting / parsing ----------
export const short = (k: PublicKey | string) => { const s = typeof k === "string" ? k : k.toBase58(); return `${s.slice(0, 4)}…${s.slice(-4)}`; };
export function fmtSol(l: bigint, maxDp = 4): string {
  const whole = l / LAMPORTS; const frac = (l % LAMPORTS).toString().padStart(9, "0").slice(0, maxDp).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}
export function fmtUsd(scaled: bigint): string {
  const n = Number(scaled) / 1e8;
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 });
}
/** "1.5" -> 1_500_000_000n; null if not a valid amount with at most `dp` decimals. */
export function parseDecimal(s: string, dp: number): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  if (f.length > dp) return null;
  return BigInt(w) * 10n ** BigInt(dp) + BigInt(f.padEnd(dp, "0") || "0");
}
export const callTitle = (c: CallData) =>
  `${ASSETS[c.asset].name} ${c.above ? "above" : "below"} ${fmtUsd(c.target)}`;
export const fmtTime = (t: number) =>
  new Date(t * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
export function fmtCountdown(sec: number): string {
  if (sec <= 0) return "0s";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return [d && `${d}d`, (d || h) && `${h}h`, (d || h || m) && `${m}m`, `${s}s`].filter(Boolean).join(" ");
}

/** What state is the call in, for display. "Unchallenged" = nobody bet against. */
export function outcomeOf(c: CallData): "open" | "right" | "wrong" | "unchallenged" | "voided" {
  if (c.status === Status.Open) return "open";
  if (c.status === Status.Refund) return c.settleTime > 0 || c.againstTotal === 0n ? "unchallenged" : "voided";
  if (c.againstTotal === 0n) return "unchallenged"; // older program versions marked these as won
  return c.status === Status.WithWon ? "right" : "wrong";
}

// ---------- plain-English errors ----------
const FRIENDLY: Record<string, string> = {
  BondTooSmall: "The bond must be at least 0.1 SOL.",
  BetTooSmall: "The smallest bet is 0.001 SOL.",
  BadTarget: "Enter a target price above zero.",
  DeadlineTooSoon: "The deadline needs to be at least a couple of minutes from now.",
  WrongCallId: "Your calls changed while you were filling this in. Reload the page and try again.",
  NotOpen: "This call has already been settled.",
  BettingClosed: "Betting on this call has closed because the deadline has passed.",
  CallerCannotFadeOwnCall: "You can't bet against your own call.",
  SideMismatch: "You already bet on the other side of this call. You can add to that side only.",
  TooEarlyToSettle: "The deadline hasn't passed yet, so this can't be settled.",
  PriceNotFullyVerified: "The price feed isn't fully verified right now. Try again in a minute.",
  WrongPriceFeed: "The price feed didn't match this asset.",
  PriceBeforeDeadline: "The latest price was published before the deadline. Wait for the next price update, then try again.",
  PriceTooOld: "The latest price is more than 5 minutes past the deadline, so it can't be used. If nobody can settle, the call can be voided after 24 hours and everyone is refunded.",
  BadPrice: "The price feed returned an unusable price. Try again in a minute.",
  PriceTooUncertain: "The price feed is too uncertain right now. Try again in a minute.",
  NotSettled: "This call hasn't been settled yet.",
  AlreadyClaimed: "You've already claimed this.",
  NothingToClaim: "There is nothing to claim here. Your side lost.",
  TooEarlyToVoid: "A call can only be voided 24 hours after its deadline.",
  VaultUnderfunded: "Something is off with this call's balance. Nothing was paid out.",
  MathOverflow: "That amount is too large.",
};
const CODE_TO_NAME: Record<number, string> = Object.fromEntries(idl.errors.map((e) => [e.code, e.name]));

export function friendlyError(e: unknown): string {
  const anyE = e as any;
  const text = [anyE?.message, anyE?.name, ...(anyE?.logs ?? anyE?.transactionLogs ?? []), safeJson(anyE)].filter(Boolean).join("\n");
  const named = text.match(/Error Code: (\w+)/);
  if (named && FRIENDLY[named[1]]) return FRIENDLY[named[1]];
  const hexCode = text.match(/custom program error: 0x([0-9a-fA-F]+)/);
  const decCode = text.match(/"Custom":\s*(\d+)/);
  const code = hexCode ? parseInt(hexCode[1], 16) : decCode ? Number(decCode[1]) : undefined;
  if (code !== undefined && CODE_TO_NAME[code] && FRIENDLY[CODE_TO_NAME[code]]) return FRIENDLY[CODE_TO_NAME[code]];
  if (/user rejected|rejected the request|declined|cancel/i.test(text)) return "You cancelled this in your wallet. Nothing was sent.";
  if (/no record of a prior credit|AccountNotFound/i.test(text)) return "Your wallet has no devnet SOL yet. Get some free at faucet.solana.com, then try again.";
  if (/insufficient (funds|lamports)|custom program error: 0x1\b|"Custom":\s*1\b/i.test(text)) return "Your wallet doesn't have enough devnet SOL for this. Get more free at faucet.solana.com.";
  if (/blockhash not found|block height exceeded|expired/i.test(text)) return "The network was slow and the request expired. Please try again.";
  if (/429|too many requests|rate limit/i.test(text)) return "The public network is busy. Wait a few seconds and try again.";
  if (/failed to fetch|networkerror|timed? ?out|ECONN|fetch failed/i.test(text)) return "Couldn't reach the network. Check your connection and try again.";
  return "Something went wrong and nothing was charged. Please try again in a moment.";
}
function safeJson(x: unknown) { try { return JSON.stringify(x); } catch { return ""; } }
