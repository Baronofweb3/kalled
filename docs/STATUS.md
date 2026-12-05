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

## Web app (added 2026-12-05)

Built in `web/`. Verified on real devnet, in Chrome with a stand-in for the Phantom extension that signs with a local key:
- `check.ts`: 29 of 29 (decoders on the live call, all 5 instructions accepted by the real program, plain-English errors).
- `ui.ts` (create, validation, wallet rejection, bet against, Blink GET/POST/error cases, a Blink bet landing on chain, settle through the UI, result card): every step passed at least once, across runs. **No single run has gone start to finish**, because the public devnet RPC kept timing out from this machine.
- `ui-claim.ts`: 24 of 24 in one run (UI claim of exactly 0.13 SOL, record pages, unchallenged call settled on the redeployed program and refunded, on-chain record untouched).
- Bugs the tests found and fixed: Blink card image crashed (flex layout), call page could show new pools before the position loaded, and good transactions failed with "Blockhash not found" on public devnet (now retried safely).

- `ui-fixes.ts` (2026-12-05): 17 of 17 in one start-to-finish run on devnet. Exact claim sentence ("You claimed 0.15 SOL (your 0.05 stake plus 0.1 won)", wallet delta 149,995,000 lamports = 0.15 SOL less the 5,000 fee, still shown after reload); error banners clear after a later successful action and after a refresh once the network returns, and a fresh error stays visible for 8 seconds first.
- `ui-claim.ts` consumed its fixture (call `G1JKCaWD…` is now claimed), so it cannot be re-run as is; `ui-fixes.ts` creates its own call.

### Not tested
- The real Phantom extension (its popup, its own network setting, its transaction warnings). Only a stand-in was used.
- A Blink rendering on X, or inside Phantom or Backpack. Only the endpoints, headers and a landed transaction were tested; dial.to was not opened. Whether X unfurls a devnet link depends on the Blinks registry and was not checked.
- Mobile layout, and any browser other than desktop Chrome.
- Deploy to Vercel. Production RPC load on the public devnet endpoint.
- `void_call` on devnet (covered by unit tests only) and the "price window missed" screen.
- Calls on BTC and ETH through the UI (library and feed reads tested; ETH's sponsored feed was 282 s old once, close to the 300 s window).

### Abandoned test calls on devnet
Interrupted runs left calls that can no longer be settled (their price windows passed): `BD1Hfs2L…`, `EsEVSWQ9…`, `Ecmm2AqJ…`. They can be voided about 24 hours after their deadlines (first one around 2026-12-06 11:53 UTC), then everyone claims a refund. Devnet play money only.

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
