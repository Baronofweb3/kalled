import { Connection, PublicKey } from "@solana/web3.js";
import { RPC_URL, fetchCall, readPrice } from "@/lib/chain";
import { toWireCall, toWirePrice, type Initial } from "@/lib/wire";
import CallView from "./CallView";

// The call is read on the server and cached for 10 seconds, so the first paint already contains the card
// instead of waiting for the browser to ask devnet. The browser then keeps it fresh exactly as before.
export const revalidate = 10;

const within = <X,>(p: Promise<X>, ms: number): Promise<X | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);

async function loadInitial(param: string): Promise<Initial> {
  const serverNow = Math.floor(Date.now() / 1000);
  try {
    const conn = new Connection(RPC_URL, "confirmed");
    const call = await within(fetchCall(conn, new PublicKey(param)), 4000);
    if (!call) return { serverNow, call: null, price: null };
    const price = await within(readPrice(conn, call.asset), 2500);
    return { serverNow, call: toWireCall(call), price: price ? toWirePrice(price) : null };
  } catch { return { serverNow, call: null, price: null }; } // bad address or RPC trouble: the browser loads it instead
}

export default async function CallPage({ params }: { params: Promise<{ call: string }> }) {
  const { call } = await params;
  return <CallView param={call} initial={await loadInitial(call)} />;
}
