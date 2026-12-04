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

- **GitHub repo: not created.** Waiting for the owner to switch GitHub accounts and say go. The CLI is currently logged in as an account that belongs to a different project.
- IDL is not published on chain (`anchor deploy` could not run its IDL step because of a root-owned `~/.npm` cache on this Mac; the program itself deployed fine). `target/idl/kalled.json` works locally.
- No web app, no Blinks (out of scope for Day 1).

- **Deployed to devnet:** `GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d`, upgrade authority is the deploy-only wallet. Cost about 0.57 SOL rent.
- **Real end-to-end run on devnet with live Pyth data** (`scripts/e2e-devnet.ts`): create, bet, settle, claim, all confirmed. Transactions are in the README. Numbers matched the maths exactly (fee 1,000,000 lamports = 2% of 0.05 SOL; caller received 0.15 SOL).

## Findings from the real run

- Public Hermes (`hermes.pyth.network`) now answers **401 unauthorized** on every price-update endpoint (only feed metadata is open). So a web app cannot fetch signed updates without an API key. The sponsored on-chain feed accounts need no key and are what the devnet run uses.
- The sponsored SOL/USD devnet feed updated about every 100+ seconds. The 300s settle window therefore fits, but with less margin than a fast feed. A key for Hermes, or posting our own update, would remove this dependence.

## Decisions worth knowing

- `void_call` after 24h is an addition beyond the original four instructions.
- Wrong call with no AGAINST bettors refunds everyone and records a loss with 0 bond lost.
- A price exactly at the target counts against the caller (above needs strictly more, below strictly less).
- Pyth confidence wider than 1% of price is refused.

## Next

1. Get a Hermes API key (or decide to rely on sponsored feeds) before building the web app.
2. Publish the IDL on chain (fix `~/.npm` ownership first).
3. Create the private GitHub repo `kalled` and push, once the owner says so.
