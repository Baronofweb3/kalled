// Server-side loaders for the list pages. Each one is time-boxed: if devnet is slow the page still renders (with skeletons)
// and the browser loads the data instead. Results are cached by the page's `revalidate`.
import { Connection, PublicKey } from "@solana/web3.js";
import { RPC_URL, listCalls, readPrice } from "./chain";
import { toWireCall, toWirePrice, type WireBoard, type WirePrice } from "./wire";

const within = <X,>(p: Promise<X>, ms: number): Promise<X | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);

async function prices(conn: Connection): Promise<Record<number, WirePrice | null>> {
  const [sol, btc] = await Promise.all([0, 1].map(async (a) => { const p = await within(readPrice(conn, a), 3000); return p ? toWirePrice(p) : null; }));
  return { 0: sol, 1: btc };
}

export async function loadBoard(caller?: string): Promise<WireBoard> {
  const serverNow = Math.floor(Date.now() / 1000);
  try {
    const conn = new Connection(RPC_URL, "confirmed");
    const [calls, pr] = await Promise.all([within(listCalls(conn, caller ? new PublicKey(caller) : undefined), 8000), prices(conn)]);
    return { serverNow, calls: calls ? calls.map(toWireCall) : null, prices: pr };
  } catch { return { serverNow, calls: null, prices: { 0: null, 1: null } }; } // bad address or RPC trouble: the browser loads it instead
}
