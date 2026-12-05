# KALLED status

Last updated: 2026-12-04. Deadline: Dec 8, 4pm ET.

## Done (verified)

- Toolchain on this Mac: Rust 1.100.1, Solana CLI 4.4.2, Anchor 1.2.2 (binary SHA-256 checked), platform-tools v1.57 (SHA-256 checked).
- Anchor program `kalled` compiles to `target/deploy/kalled.so` (about 222 KB) with `anchor build`.
- Instructions: `create_call`, `bet`, `settle`, `claim`, plus `void_call` (added so funds cannot get stuck).
- Caller record account: calls, wins, losses, total bond lost.
- 20 integration tests pass (`cd programs/kalled && cargo test`), run against the compiled `.so` in LiteSVM:
  - right call, wrong call (exact pro-rata amounts, 1 lamport dust accounted for)
  - unchallenged call (nobody AGAINST), right or wrong: full refund, no win, no loss, no fee; bond-only call; unchallenged calls cannot farm a record while a challenged call still counts
  - late bet refused (deadline second is closed, one second earlier is open)
  - stale or early price refused; price too long after deadline refused; wrong asset, partly verified, noisy and forged (non-Pyth-owned) price accounts refused
  - double claim refused; claim before settle refused; settle twice refused
  - caller cannot bet AGAINST own call; one side per wallet; bond minimum
  - void after 24h refunds everyone; price exponent scaling
- Mutation checks: removing the double-claim and late-bet guards turned exactly `double_claim_refused` and `late_bet_refused` red. Removing the unchallenged-call guard, or keeping the refund but still recording a win, each turned exactly the 5 unchallenged-call tests red and left the other 15 green. Code restored (byte-identical) after each.
- Pyth feed ids for SOL/USD, BTC/USD and ETH/USD checked against Pyth's Hermes API.
- Deploy-only keypair created at `~/.config/kalled/deploy-keypair.json` (outside the repo, mode 600). Program keypair backed up at `~/.config/kalled/program-keypair.json`.
- Local git repo with commits. Nothing pushed.
- **Deployed to devnet:** `GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d`, upgrade authority is the deploy-only wallet. Upgraded 2026-12-05 (slot 529724954) with the unchallenged-call fix; the on-chain bytes were downloaded and their SHA-256 (`623b922b…1860`) matches the local build. The first upgrade attempt failed on a network error, and its leftover buffer was closed.
- **Real end-to-end run on devnet with live Pyth data** (`scripts/e2e-devnet.ts`): create, bet, settle, claim, all confirmed. Transactions are in the README. Numbers matched the maths exactly (fee 1,000,000 lamports = 2% of 0.05 SOL; caller received 0.15 SOL).

## Not done

- **GitHub repo: not created.** Waiting for the owner to switch GitHub accounts and say go. The CLI is currently logged in as an account that belongs to a different project.
- IDL is not published on chain (`anchor deploy` could not run its IDL step because of a root-owned `~/.npm` cache on this Mac; the program itself deployed fine). `target/idl/kalled.json` works locally.
- No web app, no Blinks (out of scope for Day 1).

## Findings from the real run

- Public Hermes (`hermes.pyth.network`) now answers **401 unauthorized** on every price-update endpoint (only feed metadata is open). So a web app cannot fetch signed updates without an API key. The sponsored on-chain feed accounts need no key and are what the devnet run uses.
- The sponsored SOL/USD devnet feed updated about every 100+ seconds. The 300s settle window therefore fits, but with less margin than a fast feed. A key for Hermes, or posting our own update, would remove this dependence.

## Decisions worth knowing

- `void_call` after 24h is an addition beyond the original four instructions.
- **Unchallenged calls (no AGAINST stake), right or wrong, refund everyone and leave the caller record untouched** (changed 2026-12-05; before, a right one counted as a win and a wrong one as a loss). Known gap: a second wallet can still stake AGAINST to make a call count.
- A price exactly at the target counts against the caller (above needs strictly more, below strictly less).
- Pyth confidence wider than 1% of price is refused.

## Next

1. Get a Hermes API key (or decide to rely on sponsored feeds) before building the web app.
2. Publish the IDL on chain (fix `~/.npm` ownership first).
3. Create the private GitHub repo `kalled` and push, once the owner says so.
