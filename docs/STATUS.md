# KALLED status

Last updated: 2026-12-04. Deadline: Dec 8, 4pm ET.

## Done (verified)

- Toolchain on this Mac: Rust 1.100.1, Solana CLI 4.4.2, Anchor 1.2.2 (binary SHA-256 checked), platform-tools v1.57 (SHA-256 checked).
- Anchor program `kalled` compiles to `target/deploy/kalled.so` (about 222 KB) with `anchor build`.
- Instructions: `create_call`, `bet`, `settle`, `claim`, plus `void_call` (added so funds cannot get stuck).
- Caller record account: calls, wins, losses, total bond lost.
- 18 integration tests pass (`cd programs/kalled && cargo test`), run against the compiled `.so` in LiteSVM:
  - right call, wrong call (exact pro-rata amounts, 1 lamport dust accounted for)
  - nobody on one side (both variants: wrong and right) refunds
  - late bet refused (deadline second is closed, one second earlier is open)
  - stale or early price refused; price too long after deadline refused; wrong asset, partly verified, noisy and forged (non-Pyth-owned) price accounts refused
  - double claim refused; claim before settle refused; settle twice refused
  - caller cannot bet AGAINST own call; one side per wallet; bond minimum
  - void after 24h refunds everyone; price exponent scaling
- Mutation check: temporarily removing the double-claim and late-bet guards turned exactly `double_claim_refused` and `late_bet_refused` red. The program was restored afterwards.
- Pyth feed ids for SOL/USD, BTC/USD and ETH/USD checked against Pyth's Hermes API.
- Deploy-only keypair created at `~/.config/kalled/deploy-keypair.json` (outside the repo, mode 600). Program keypair backed up at `~/.config/kalled/program-keypair.json`.
- Local git repo with commits. Nothing pushed.

## Not done

- **Devnet deploy: BLOCKED.** The deploy wallet `9bYk9PBbVqKzyBGAmR78NGVndvggqJCAnCSLWD9QuqZF` has 0 SOL. The devnet RPC faucet is closed (`410: use faucet.solana.com`). Needs a manual request at https://faucet.solana.com. The program id `GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d` is reserved but not yet on chain.
- **GitHub repo: not created.** Waiting for the owner to switch GitHub accounts and say go. The CLI is currently logged in as an account that belongs to a different project.
- No test against real Pyth data on devnet yet (the tests use planted accounts that match Pyth's layout). That is the first thing to do after deploy.
- No web app, no Blinks (out of scope for Day 1).

## Decisions worth knowing

- `void_call` after 24h is an addition beyond the original four instructions.
- Wrong call with no AGAINST bettors refunds everyone and records a loss with 0 bond lost.
- A price exactly at the target counts against the caller (above needs strictly more, below strictly less).
- Pyth confidence wider than 1% of price is refused.

## Next

1. Fund the deploy wallet, `anchor deploy` to devnet, put the confirmed program id in the README.
2. Run one end-to-end call on devnet with a real Pyth update (create, bet, settle, claim).
3. Create the private GitHub repo `kalled` and push, once the owner says so.
