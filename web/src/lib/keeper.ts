// The keeper: anyone can settle a call (and void an abandoned one), so a bot can do it for everybody. It holds no authority
// over funds: settle and void_call are permissionless and the program decides the outcome from Pyth's on-chain price, so a
// keeper can only act at a moment anyone could have acted. Its wallet only pays transaction fees.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  CALL_SIZE, PROGRAM_ID, SETTLE_WINDOW, VOID_AFTER, Status, buildTx, decodeCall, friendlyError, readPrice, sendSignedResilient, settleIx, voidIx,
  type CallData, type PriceInfo,
} from "./chain";

/** Byte offset of `status` inside a Call account (8 discriminator + 32 caller + 8 id + 1 asset + 1 above + 5 x 8 numbers). */
export const STATUS_OFFSET = 90;

export type KeeperAction = { kind: "settle"; call: CallData; price: PriceInfo } | { kind: "void"; call: CallData };

/** Pure: what should a keeper do at `now`, given the open calls and the latest price per asset? Settle first, then void. */
export function planKeeper(openCalls: CallData[], prices: Record<number, PriceInfo | null>, now: number): KeeperAction[] {
  const actions: KeeperAction[] = [];
  for (const call of [...openCalls].sort((a, b) => a.deadline - b.deadline)) {
    if (call.status !== Status.Open || now < call.deadline) continue;
    const p = prices[call.asset];
    if (p && p.full && p.publishTime >= call.deadline && p.publishTime <= call.deadline + SETTLE_WINDOW) actions.push({ kind: "settle", call, price: p });
    else if (now >= call.deadline + VOID_AFTER) actions.push({ kind: "void", call });
  }
  return actions;
}

/** Only the calls that are still open, filtered on the RPC side (one small request instead of every call ever made). */
export async function listOpenCalls(conn: Connection): Promise<CallData[]> {
  const res = await conn.getProgramAccounts(PROGRAM_ID, {
    commitment: "confirmed",
    filters: [{ dataSize: CALL_SIZE }, { memcmp: { offset: STATUS_OFFSET, bytes: "1" } }], // base58 "1" is the single byte 0 = Open
  });
  const out: CallData[] = [];
  for (const r of res) { try { out.push(decodeCall(r.pubkey, r.account.data)); } catch { /* not a call */ } }
  return out;
}

/** One flaky RPC read must not cost a whole run: the price window is only 5 minutes, and runs are a minute apart. */
export async function reliably<X>(f: () => Promise<X>, tries = 4, pauseMs = 500): Promise<X> {
  for (let i = 1; ; i++) {
    try { return await f(); } catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, pauseMs * i)); }
  }
}

export interface KeeperResult { kind: "settle" | "void"; call: string; result: "confirmed" | "sent" | "failed"; signature?: string; error?: string }

export async function runKeeper(conn: Connection, keeper: Keypair, opts: { now?: number; dryRun?: boolean; only?: string; maxActions?: number; confirmMs?: number } = {}) {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const open = await reliably(() => listOpenCalls(conn));
  const due = open.filter((c) => now >= c.deadline);
  const assets = [...new Set(due.map((c) => c.asset))];
  const prices: Record<number, PriceInfo | null> = {};
  await Promise.all(assets.map(async (a) => { prices[a] = await reliably(() => readPrice(conn, a)).catch(() => null); }));
  let plan = planKeeper(open, prices, now);
  if (opts.only) plan = plan.filter((a) => a.call.address.toBase58() === opts.only);
  const planned = plan.map((a) => ({ kind: a.kind, call: a.call.address.toBase58() }));
  // what the keeper saw, for monitoring: the newest price it read per asset, as seconds relative to now
  const seen: Record<string, { publishedSecondsAgo: number; full: boolean } | null> = {};
  for (const a of assets) seen[String(a)] = prices[a] ? { publishedSecondsAgo: now - prices[a]!.publishTime, full: prices[a]!.full } : null;
  if (opts.dryRun) return { now, open: open.length, due: due.length, seen, planned, results: [] as KeeperResult[] };

  const results: KeeperResult[] = [];
  for (const a of plan.slice(0, opts.maxActions ?? 4)) {
    const call = a.call.address.toBase58();
    try {
      const ix = a.kind === "settle" ? settleIx(keeper.publicKey, a.call, a.price.account) : voidIx(keeper.publicKey, a.call.address);
      const { tx, blockhash, lastValidBlockHeight } = await buildTx(conn, keeper.publicKey, [ix]);
      tx.sign(keeper);
      const signature = await sendSignedResilient(conn, tx.serialize());
      const confirmed = await Promise.race([
        conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed").then((r): "failed" | "confirmed" => (r.value.err ? "failed" : "confirmed")),
        new Promise<"sent">((r) => setTimeout(() => r("sent"), opts.confirmMs ?? 9000)),
      ]);
      results.push({ kind: a.kind, call, result: confirmed, signature });
    } catch (e) { results.push({ kind: a.kind, call, result: "failed", error: friendlyError(e) }); }
  }
  return { now, open: open.length, due: due.length, seen, planned, results };
}

export function keeperFromEnv(raw: string | undefined): Keypair | null {
  if (!raw) return null;
  try { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))); } catch { return null; }
}
export { PublicKey };
