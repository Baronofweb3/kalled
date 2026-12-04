# KALLED

**Crypto calls become markets with skin in the game.**

A caller posts a price call (SOL, BTC or ETH, above or below a target, by a deadline) and must lock a SOL
bond behind it. Anyone can bet **WITH** or **AGAINST**. After the deadline anyone can settle the call with a
[Pyth](https://pyth.network) price. Every caller builds an on-chain record: calls, wins, losses, total bond lost.

Hackathon entry: Solana perps and prediction markets. Solo build. **Devnet only.**

## How a call resolves

| Outcome | Who gets paid |
|---|---|
| Caller is **right** | The AGAINST pool, minus a 2% caller fee, goes pro-rata to WITH stakers. The caller's bond counts as a WITH stake, and the caller also receives the 2% fee. |
| Caller is **wrong** | The caller's bond plus the whole WITH pool go pro-rata to AGAINST stakers. |
| Wrong, but nobody bet AGAINST | Everyone is refunded; the bond is not lost (a loss is still recorded). |
| Right, but nobody bet AGAINST | Everyone gets their stake back; no fee. |
| Nobody settles within 24h of the deadline | Anyone can `void_call`; everyone is refunded. Funds can never be stuck. |

"Above" wins only if the settle price is strictly greater than the target, "below" only if strictly less.

## Why Solana

- **Pyth is native.** Settlement uses a Pyth price update posted on-chain; the program checks owner, feed id,
  full verification, confidence and `publish_time`. No trusted oracle operator, and anyone can settle.
- **Cheap, fast enough for small bets.** A bet is a single cheap transaction, so a 0.01 SOL bet is practical.
- **One account per call holds the money.** Stakes sit in the call's PDA; claims pay out directly from it.

## Rules enforced on-chain

- Minimum bond 0.1 SOL, minimum bet 0.001 SOL, deadline at least 60s ahead.
- No bets at or after the deadline. No settling before the deadline.
- Settle price must be published in `[deadline, deadline + 300s]`; early or stale prices are refused.
- Wrong feed, partially verified update, or confidence wider than 1% of price is refused.
- The caller cannot bet AGAINST their own call. One side per wallet per call.
- A position can be claimed once. Losing positions get `NothingToClaim`.
- All maths is exact integer maths (`u128` intermediates, floor division). No floats.

## Instructions

`create_call`, `bet`, `settle`, `claim`, `void_call`. Accounts: `CallerRecord` (per caller), `Call`, `Position`.
Target prices are USD with 8 decimals (`1e8` = $1.00).

## Program id

```
GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d
```

**Deployment status: not deployed yet.** See `docs/STATUS.md` for the current state.

## Run it

Needs Rust, Solana CLI (Agave 4.x) and Anchor 1.2.x.

```bash
anchor build                      # builds target/deploy/kalled.so and the IDL
cd programs/kalled && cargo test  # 18 tests, run in LiteSVM, no network needed
```

Tests run the compiled program in [LiteSVM](https://github.com/LiteSVM/litesvm) with a controllable clock and
planted Pyth price accounts, so deadlines, stale prices and settlement are tested without waiting.

Deploy (devnet, needs a funded keypair outside the repo):

```bash
solana config set --url devnet --keypair ~/.config/kalled/deploy-keypair.json
anchor deploy --provider.cluster devnet
```

## Known limits (honest list)

- A caller who is wrong and unchallenged loses nothing, and one who is right and unchallenged wins for free.
  The record counts these; read it alongside the size of the AGAINST pool. This is inherent to the design.
- Floor division leaves at most a few lamports of dust per call in the call account.
- Not audited. Devnet only. No web app or Blinks yet.
