import { timingSafeEqual } from "node:crypto";
import { Connection } from "@solana/web3.js";
import { RPC_URL } from "@/lib/chain";
import { keeperFromEnv, runKeeper } from "@/lib/keeper";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * Call this every minute from any scheduler (see README). It settles every call whose Pyth price is on chain inside its
 * 5-minute window, and voids calls nobody settled within 24 hours. Idempotent and safe to call as often as you like.
 * Auth: `Authorization: Bearer <KEEPER_TOKEN>` (or ?token=). Optional: ?dry=1 (plan only), ?only=<call address>.
 */
async function handle(req: Request) {
  const token = process.env.KEEPER_TOKEN, keeper = keeperFromEnv(process.env.KEEPER_SECRET_KEY);
  if (!token || !keeper) return json({ error: "The keeper is not configured on this deployment." }, 503);
  const url = new URL(req.url);
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "") || url.searchParams.get("token") || "";
  if (!given || !same(given, token)) return json({ error: "Not authorised." }, 401);
  try {
    const conn = new Connection(RPC_URL, "confirmed");
    const out = await runKeeper(conn, keeper, { dryRun: url.searchParams.get("dry") === "1", only: url.searchParams.get("only") ?? undefined });
    const lamports = await conn.getBalance(keeper.publicKey).catch(() => null);
    return json({ ok: true, keeper: keeper.publicKey.toBase58(), lamports, lowBalance: lamports !== null && lamports < 20_000_000, ...out });
  } catch (e) {
    console.error("[keeper] run failed:", String((e as Error)?.message ?? e).slice(0, 200)); // shows in the host's logs; never includes the key
    return json({ ok: false, error: "The keeper could not reach the network. It will try again on the next run.", detail: String((e as Error)?.message ?? e).slice(0, 120) }, 502);
  }
}
export const GET = handle;
export const POST = handle;
