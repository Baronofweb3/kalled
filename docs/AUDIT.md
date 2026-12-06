# Audit, 2026-12-06: where the money is, and what is on devnet

## Where funds sit, by state

Every stake sits in the **call account** (a program-owned address). Never in a wallet, a pool or a treasury. A position account holds only its own rent (about 0.00054 SOL, paid by the bettor).

| State | Where the money is | What can happen next |
|---|---|---|
| Open | All stakes in the call account | Bets until the deadline. |
| Closed, waiting for price / Ready to settle | Same, untouched | Settles with a valid Pyth price. |
| Settled, unclaimed | Same lamports; winners' payouts wait there | Each winner claims. |
| Settled, claimed | Only rent and rounding dust remain | Nothing. |
| Unsettled, price window missed (status still Open) | Same, untouched | From deadline + 24 h anyone runs `void_call`, then everyone claims their stake. |
| Refunded (voided) | Same | Claim returns each stake in full. |
| Unchallenged | Same | Claim returns each stake in full, straight after settle. |

- **Claims never expire** (`claim` has no time check) and **nothing is ever swept**: no instruction moves funds except `claim`, and there is no treasury or admin transfer.
- **Caveats, stated plainly:**
  - Rent on call and position accounts is never reclaimed (no close instruction).
  - Floor division leaves a few lamports of dust per call in the call account.
  - **The program is upgradeable and the deploy wallet holds the upgrade authority.** It is the one privileged key: it could upgrade the program to different code. Before real money it should be made immutable or handed to a multisig.
- **Checked on chain:** for every call account, lamports above rent equal staked minus paid out (difference 0 lamports on all 29 calls). 1.57 SOL sat in the 12 calls that were open or unsettled; every settled call held 0.

## Devnet snapshot (29 calls, 50 positions)

By state: 6 called it, 6 kalled out, 5 unchallenged, 11 unsettled (price window missed), 1 open.

**Automated test wallets** (public addresses; they only run the end-to-end tests, and are excluded from the leaderboard, see `web/src/config/test-wallets.ts`):

| Wallet | Role |
|---|---|
| `9bYk9PBbVqKzyBGAmR78NGVndvggqJCAnCSLWD9QuqZF` | deploy wallet; makes the tests' calls (17 calls) |
| `GibqXVkFnNf3oZWc9aSx6ribnMQY9Nxi5YKvq7WF78xE` | demo bettor; bets against them once per run (17 bets, 7 calls of its own) |

These two made 24 of the 29 calls. The other 5 belong to two wallets that are not test wallets (`EC7NHNea…oTC6` and `AAgSKnL1…ZHb3`); they only bet on each other's calls. The demo bettor has the most bets because every test run adds one.

**Why calls sit unsettled:** a call settles only with a Pyth price published within 5 minutes after its deadline. Calls whose deadline passed with nobody present (interrupted test runs, and calls made by hand) missed that window. Their stakes are safe and refundable 24 hours after the deadline.
