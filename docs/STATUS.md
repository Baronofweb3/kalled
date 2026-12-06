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

## Web app (added 2026-12-05, redesigned 2026-12-05)

Built in `web/` (Next.js). Verified on real devnet, in Chrome, with a stand-in for the Phantom extension that signs with a local key. Results on the final build (design consistency pass, 2026-12-06):
- `check.ts`: **61 of 61**. Decoders on a live call; every instruction accepted by the real program; the bet preview against hand-worked amounts; call states; records and the leaderboard (contested calls only, 3 to rank); the price field's formatting; the token file (colour rule, and the control border reaching 3:1 on the page, cards and hover fill); error mapping.
- `ui.ts`: **all passed, start to finish in one run (49 checks)**: create, validation, wallet rejection, bet, Blink GET/POST/errors and a Blink bet landing on chain, settle through the UI, claim, an unchallenged call refunded on the redeployed program, record pages, no uncaught page errors.
- `ui-fixes.ts`: **all passed**. The exact claim sentence; error banners clearing after a later success and after a refresh.
- `builder.ts`: **38 of 38** at desktop and 375px. Keyboard use of the dropdown and direction control, ETH disabled, above green / below purple, no highlight block, thousands separators, the caret staying put mid-edit, a full `$100,000.00` never truncated, "Use current price", the branded custom deadline, shared radius and purple focus ring.
- `sweep.ts`: **16 of 16 pages and sizes, no problems**: no native controls, no large text in mono, red only for kalled-out verdicts and errors, above/below colours, 3:1 on every interactive control, nothing overflowing sideways at 375px. Proven able to fail: with the old faint border put back it flagged the wallet button, dropdown, segmented controls and ghost buttons at 1.32:1.
- `a11y.ts` (axe-core, WCAG 2.0/2.1/2.2 A and AA plus best practice): **0 violations on 8 pages at desktop and 375px**.
- Lighthouse on the call page, mobile profile, local production build, 3 runs: **performance 97 to 98, accessibility 100, best practices 100** (LCP 0.6 to 0.7 s, TBT 20 ms, CLS 0.098).

One unexplained failure to know about: on the previous build, `ui.ts` once timed out waiting for the Settle button. Chain history showed the SOL feed was written only once in that call's 5-minute window (at +99 s). A diagnostic then reproduced the situation and the page showed "Ready to settle" within 6 seconds of a valid price landing, so it is not a page bug; the feed currently publishes about every 19 s (SOL) and 65 s (BTC), measured over 12 minutes. It did not recur on the final build. `ui.ts` now prints whether the page or a quiet feed is to blame. Pyth's devnet pusher can have quiet spells, which can leave a call without a price inside its window; such a call can be voided after 24 hours.

What the design pass found and fixed: headline-sized text in mono in five places (the card's target price, record stats, the win-rate ring, the record heading, the builder); native selects and a native date picker; a highlight block behind the target price; faint control borders; and a sentence in the call table that did not follow the colour rule.

Earlier fixes still in force: server-rendered call page with a 10 s cache (LCP 3.7 s to 0.6 s), the hydration mismatch fix, links not told apart by colour alone, labels matching accessible names, an `h1` on every call page, the Blink card crash, and good transactions failing with "Blockhash not found" on public devnet (retried safely).

### Not tested
- The real Phantom extension (its popup, its own network setting, its transaction warnings). Only a stand-in was used.
- A Blink rendering on X, or inside Phantom or Backpack. Only the endpoints, headers, card images and a landed transaction were tested; dial.to was not opened. Whether X unfurls a devnet link depends on the Blinks registry and was not checked.
- Browsers other than desktop Chrome (the 375px layout was checked in Chrome at phone size, not on a real phone or in Safari).
- Deploy to Vercel (the Lighthouse run is a local production build; Vercel adds a CDN). Production RPC load on the public devnet endpoint.
- Share images fetched by X's or Telegram's crawlers. They render in about 3 s cold and instantly when cached; whether a crawler waits that long was not tested.
- `void_call` on devnet (covered by unit tests only) and the "price window missed" screen on a call someone could still void.
- Calls on BTC through the UI (the library and feed reads are tested; calls were made on SOL). ETH is shown as "coming soon".
- `ui-claim.ts` was retired: it spent its one-time fixture and `ui.ts` covers the same checks.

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
