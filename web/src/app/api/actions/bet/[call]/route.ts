import { Connection, PublicKey } from "@solana/web3.js";
import {
  MIN_BET, RPC_URL, Side, Status, betIx, buildTx, callTitle, fetchCall, fetchPosition, fmtSol, fmtTime, fmtUsd,
  parseDecimal, toBase64, friendlyError,
} from "@/lib/chain";
import { CORS, actionError, json, options, originOf } from "@/lib/actions";

export const dynamic = "force-dynamic";
export const OPTIONS = options;

const conn = () => new Connection(RPC_URL, "confirmed");
const parse = (s: string) => { try { return new PublicKey(s); } catch { return null; } };

export async function GET(req: Request, ctx: { params: Promise<{ call: string }> }) {
  const { call: param } = await ctx.params;
  const address = parse(param);
  if (!address) return actionError("This isn't a valid call link.", 404);
  const call = await fetchCall(conn(), address).catch(() => null);
  if (!call) return actionError("That call doesn't exist on devnet.", 404);

  const origin = originOf(req);
  const base = `${origin}/api/actions/bet/${param}`;
  const now = Math.floor(Date.now() / 1000);
  const title = callTitle(call);
  const open = call.status === Status.Open && now < call.deadline;
  const description =
    `Called by ${call.caller.toBase58().slice(0, 4)}…${call.caller.toBase58().slice(-4)} with a ${fmtSol(call.bond)} SOL bond. ` +
    `Deadline ${fmtTime(call.deadline)}. Pools: ${fmtSol(call.withTotal)} SOL with, ${fmtSol(call.againstTotal)} SOL against. ` +
    `Bet with the caller or against them. Devnet.`;
  const icon = `${origin}/api/icon?t=${encodeURIComponent(title)}&s=${encodeURIComponent(fmtUsd(call.target))}`;

  if (!open) {
    return json({
      type: "action", icon, title, description, label: "Betting closed", disabled: true,
      error: { message: call.status === Status.Open ? "Betting has closed: the deadline has passed." : "This call has been settled." },
    });
  }
  return json({
    type: "action", icon, title: `${title} by ${fmtTime(call.deadline)}`, description, label: "Bet",
    links: {
      actions: [
        { type: "transaction", label: "0.01 SOL with", href: `${base}?side=with&amount=0.01` },
        { type: "transaction", label: "0.01 SOL against", href: `${base}?side=against&amount=0.01` },
        {
          type: "transaction", label: "Bet", href: `${base}?side={side}&amount={amount}`,
          parameters: [
            { name: "side", type: "radio", label: "Your side", required: true,
              options: [{ label: "With the caller", value: "with", selected: true }, { label: "Against the caller", value: "against" }] },
            { name: "amount", type: "number", label: "Amount in SOL (min 0.001)", required: true, min: 0.001 },
          ],
        },
      ],
    },
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ call: string }> }) {
  try {
    const { call: param } = await ctx.params;
    const address = parse(param);
    if (!address) return actionError("This isn't a valid call link.", 404);
    const body = await req.json().catch(() => ({}));
    const account = typeof body?.account === "string" ? parse(body.account) : null;
    if (!account) return actionError("Connect a wallet to bet.");

    const url = new URL(req.url);
    const sideParam = (url.searchParams.get("side") ?? "").toLowerCase();
    if (sideParam !== "with" && sideParam !== "against") return actionError("Choose a side: with or against the caller.");
    const amount = parseDecimal(url.searchParams.get("amount") ?? "", 9);
    if (amount === null || amount < MIN_BET) return actionError("The smallest bet is 0.001 SOL.");
    if (amount > 1_000n * 1_000_000_000n) return actionError("That amount is too large.");

    const c = conn();
    const call = await fetchCall(c, address);
    if (!call) return actionError("That call doesn't exist on devnet.", 404);
    const now = Math.floor(Date.now() / 1000);
    if (call.status !== Status.Open) return actionError("This call has already been settled.");
    if (now >= call.deadline - 5) return actionError("Betting has closed because the deadline has passed.");
    const side = sideParam === "with" ? Side.With : Side.Against;
    if (side === Side.Against && call.caller.equals(account)) return actionError("You can't bet against your own call.");
    const existing = await fetchPosition(c, address, account);
    if (existing && existing.amount > 0n && existing.side !== side) {
      return actionError("You already bet on the other side of this call. You can add to that side only.");
    }

    const { tx } = await buildTx(c, account, [betIx(account, address, side, amount)]);
    const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    return json({
      type: "transaction",
      transaction: toBase64(bytes),
      message: `Betting ${fmtSol(amount)} SOL ${side === Side.With ? "with" : "against"} the caller on ${callTitle(call)}.`,
    });
  } catch (e) {
    return actionError(friendlyError(e), 500);
  }
}
