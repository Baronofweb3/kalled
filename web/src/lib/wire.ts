// Plain-JSON forms of a call and a price, so a server component can hand them to the browser
// (PublicKey and bigint are not safe to pass as-is). Display plumbing only: no chain maths here.
import { PublicKey } from "@solana/web3.js";
import type { CallData, PriceInfo } from "./chain";

export interface WireCall {
  address: string; caller: string; id: string; asset: number; above: boolean; target: string; deadline: number; bond: string;
  withTotal: string; againstTotal: string; status: number; fee: string; settlePrice: string; settleTime: number;
}
export interface WirePrice { account: string; usd: number; scaled: string; conf: number; publishTime: number; full: boolean }
export interface Initial { serverNow: number; call: WireCall | null; price: WirePrice | null }

export const toWireCall = (c: CallData): WireCall => ({
  address: c.address.toBase58(), caller: c.caller.toBase58(), id: c.id.toString(), asset: c.asset, above: c.above, target: c.target.toString(),
  deadline: c.deadline, bond: c.bond.toString(), withTotal: c.withTotal.toString(), againstTotal: c.againstTotal.toString(), status: c.status,
  fee: c.fee.toString(), settlePrice: c.settlePrice.toString(), settleTime: c.settleTime,
});
export const fromWireCall = (w: WireCall): CallData => ({
  address: new PublicKey(w.address), caller: new PublicKey(w.caller), id: BigInt(w.id), asset: w.asset, above: w.above, target: BigInt(w.target),
  deadline: w.deadline, bond: BigInt(w.bond), withTotal: BigInt(w.withTotal), againstTotal: BigInt(w.againstTotal), status: w.status,
  fee: BigInt(w.fee), settlePrice: BigInt(w.settlePrice), settleTime: w.settleTime,
});
export const toWirePrice = (p: PriceInfo): WirePrice => ({ account: p.account.toBase58(), usd: p.usd, scaled: p.scaled.toString(), conf: p.conf, publishTime: p.publishTime, full: p.full });
export const fromWirePrice = (w: WirePrice): PriceInfo => ({ account: new PublicKey(w.account), usd: w.usd, scaled: BigInt(w.scaled), conf: w.conf, publishTime: w.publishTime, full: w.full });

/** Everything a list page needs, as plain JSON, rendered on the server so the first paint is never empty. */
export interface WireBoard { serverNow: number; calls: WireCall[] | null; prices: Record<number, WirePrice | null> }
