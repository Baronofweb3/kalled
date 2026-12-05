// "If you're right you get about X SOL". Reuses the program-mirroring payoutFor from chain.ts; no new maths.
import { FEE_BPS_NUM, Side, Status, payoutFor, type CallData } from "./chain";

export interface Preview { payout: bigint; stakeBackOnly: boolean }

/** What a bet of `amount` on `side` would pay if that side turns out right, given the pools as they are now. */
export function previewPayout(call: CallData, side: number, amount: bigint, isCaller: boolean, existing = 0n): Preview | null {
  if (amount <= 0n) return null;
  const stake = existing + amount;
  const withTotal = call.withTotal + (side === Side.With ? amount : 0n);
  const againstTotal = call.againstTotal + (side === Side.Against ? amount : 0n);
  // Nobody on the other side: the call refunds everyone, so the best case is your stake back.
  if (side === Side.With && againstTotal === 0n) return { payout: stake, stakeBackOnly: true };
  const winning = { ...call, withTotal, againstTotal, status: side === Side.With ? Status.WithWon : Status.AgainstWon,
    fee: side === Side.With ? (againstTotal * FEE_BPS_NUM) / 10_000n : 0n };
  const owner = isCaller ? call.caller : call.address; // any key that is not the caller for non-callers
  return { payout: payoutFor(winning, { owner, side, amount: stake, claimed: false }), stakeBackOnly: false };
}
