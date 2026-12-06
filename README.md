# KALLED

**Crypto calls become markets with skin in the game.**

A caller posts a price call (SOL or BTC, above or below a target, by a deadline; ETH is coming soon) and must lock a SOL
bond behind it. Anyone can bet **WITH** or **AGAINST**. After the deadline anyone can settle the call with a
[Pyth](https://pyth.network) price. Every caller builds an on-chain record: calls, wins, losses, total bond lost.

Hackathon entry: Solana perps and prediction markets. Solo build. **Devnet only.**

## What if nobody settles a call?

- A call settles using a Pyth price published within 5 minutes after the deadline.
- A keeper settles calls automatically, but free schedulers aren't guaranteed to hit that window.
- If a call is missed, nobody loses money: 24 hours after the deadline anyone can trigger a full refund of every stake and bond, and the app shows a Refund button.
- Calls nobody bet against are refunded in full and never count on a record.

More detail, and how to set up the keeper, is in [Settling when nobody is awake](#settling-when-nobody-is-awake).

## How a call resolves

| Outcome | Who gets paid |
|---|---|
| Caller is **right** | The AGAINST pool, minus a 2% caller fee, goes pro-rata to WITH stakers. The caller's bond counts as a WITH stake, and the caller also receives the 2% fee. |
| Caller is **wrong** | The caller's bond plus the whole WITH pool go pro-rata to AGAINST stakers. |
| **Unchallenged**: nobody bet AGAINST (right or wrong) | Everyone is refunded in full. Nothing was at risk, so the caller's record is **not touched**: no win, no loss, no fee. |
| Nobody settles within 24h of the deadline | Anyone can `void_call`; everyone is refunded. Funds can never be stuck. |

"Above" wins only if the settle price is strictly greater than the target, "below" only if strictly less.

## Call lifecycle

One set of states, shown the same on every page (cards, call page, records, share images):

| State | Meaning |
|---|---|
| Open | Before the deadline; bets are open. |
| Closed, waiting for price | Past the deadline; waiting for the first Pyth price. |
| Ready to settle | A valid price is on chain; anyone can settle. |
| Settled, called it / kalled out | The verdict. Counts on the caller's record if someone bet against it. |
| Unsettled, price window missed | Nobody settled in the 5 minutes after the deadline. Stakes are safe; everyone can **Refund** from deadline + 24 h. |
| Refunded | A missed call after it was voided. |
| Unchallenged, refunded | Nobody bet against it, so everyone is refunded and it never counts. |

Past-deadline cards never show a live price or "Right if". Home lists only open calls under "Live calls"; missed, refunded and unchallenged calls sit in a collapsed, labelled section. The Refund button sends void and claim in one transaction (tested in the program tests).

## Settling when nobody is awake

A call settles with a Pyth price published within 5 minutes after its deadline. Pyth's feed accounts hold only the latest price, so if nobody settles in that window it closes. **Funds are never stuck:** after 24 hours anyone can refund. The options, and what was done:

- **Pull-style settlement (post the price from the deadline): not possible without a key.** It needs a signed historical price. Pyth's Hermes has required an API key since August 26, 2026 (a free trial, then paid plans); Hermes, Hermes beta and Benchmarks all answered `401` without one. [Pyth docs](https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes). With a key, the right fix is a program change: accept the one update that covers the deadline (`prev_publish_time < deadline <= publish_time`) at any later time. That removes the window and cannot be cherry-picked. It is not built: it cannot be tested live without a key, and it means upgrading a program holding funds.
- **A keeper: built and tested.** `GET/POST /api/keeper` settles every call whose price is on chain inside its window, and voids calls nobody settled in 24 h. It needs no Pyth key (it reads the on-chain feed). It has no power over funds: `settle` and `void_call` are permissionless and the program decides the result, so the keeper can only act when anyone could. Its wallet pays fees only.
- **A wider window in the program: rejected.** Without the unique-update rule, a longer window lets whoever settles pick the price by choosing when to settle. That is a fairness cost, not a fix.

**Setting up the keeper** (the part you do once):
1. Make a fee-only wallet: `solana-keygen new -o keeper.json`, fund it with a little devnet SOL (0.3 is plenty for thousands of settles).
2. In Vercel, set `KEEPER_SECRET_KEY` to the contents of `keeper.json` (a JSON array) and `KEEPER_TOKEN` to a long random string. Never commit these.
3. Have a scheduler call `https://<your-site>/api/keeper` **every minute** with the header `Authorization: Bearer <KEEPER_TOKEN>` (or `?token=`). `?dry=1` shows the plan without acting. The response includes the keeper's balance and a `lowBalance` flag to alert on.

**Trade-offs:** the 5-minute window is shorter than the schedulers you can get for free. Vercel Hobby cron runs once a day. GitHub Actions cron's shortest interval is 5 minutes and it often runs late. So the keeper needs an external scheduler that can call a URL every minute (a free plan from a service such as cron-job.org should; it has not been tested here). Sponsored devnet feeds publish about every 19 s (SOL) and 65 s (BTC), so a one-minute schedule usually lands inside the window, but it is a best effort, not a guarantee. The keeper key is a hot key on the server; it holds only fees. If a run is missed the refund path still applies.

## Leaderboard

Every caller with at least 1 contested call (someone bet against it, and it settled) is listed. Callers with 3 or more are ranked by wins, then win rate; the rest are listed as **provisional** without a rank. Wallets that only run the automated tests are left off (`web/src/config/test-wallets.ts`: the deploy wallet `9bYk…uqZF` and the demo bettor `Gibq…78xE`); the page says so in a footnote and their record pages still work. Nothing is invented or edited: these are the on-chain results. See `docs/AUDIT.md` for the funds audit.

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
- A call nobody challenged counts as neither a win nor a loss, so a record is not padded by calls nobody took on (see Known limits for the one remaining gap).
- A position can be claimed once. Losing positions get `NothingToClaim`.
- All maths is exact integer maths (`u128` intermediates, floor division). No floats.

## Instructions

`create_call`, `bet`, `settle`, `claim`, `void_call`. Accounts: `CallerRecord` (per caller), `Call`, `Position`.
Target prices are USD with 8 decimals (`1e8` = $1.00).

## Program id

```
GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d
```

**Deployed on Solana devnet** (upgradeable program, 221,992 bytes). Verify with
`solana program show GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d --url devnet`.

### Real run on devnet with live Pyth data (2026-12-04)

`scripts/e2e-devnet.ts` creates a call, bets against it from a second wallet, waits for the deadline, and
settles with Pyth's live SOL/USD devnet feed account. Result of one run:

| Step | Transaction |
|---|---|
| create_call (SOL above $50.90, 0.1 SOL bond) | [4wME3hE1...](https://explorer.solana.com/tx/4wME3hE1USmiiumo7ihWiirfKiRigoUM7vgUqF3vPzwwRaGJEgeRanH8Q8aAsh9tcRX44jBKSALe1isbyJUrKrKL?cluster=devnet) |
| bet AGAINST 0.05 SOL | [FC1KUPTB...](https://explorer.solana.com/tx/FC1KUPTB1iavqUenLrAMbgfDLYnUnDcjCNfgi3qaveCDCaE51ij7VQYsEFtRvFERePD3tfLDCr47QukchtjFLd7?cluster=devnet) |
| settle (Pyth $54.83, published deadline+107s) | [2Q57BfEd...](https://explorer.solana.com/tx/2Q57BfEdH4LiAHnVsH2GbMwT9zUBS94zNgQSNvvNPftn7BK36xgNRSGjFboeE6UcHH2yjYoqWU1zLR6Ca9LgUyEs?cluster=devnet) |
| caller claim (0.15 SOL: bond + 0.05 pool incl. 2% fee) | [5mhiDWsa...](https://explorer.solana.com/tx/5mhiDWsaq1jWeEoGVxyYwPyD72gZjk13jEdcN4j3p5Rjsn1HLrKXkUwB5mPHEDY8MB11BcL5NfXvQ4Lqsy8yVDr6?cluster=devnet) |

The AGAINST bettor's claim was refused (`NothingToClaim`). Caller record afterwards: 1 call, 1 win, 0 losses.
The target was set at 90% of the live price on purpose, so this run shows the mechanics, not a forecast.

Run it yourself (keys are read from `~/.config/kalled/`, never from the repo):

```bash
cd scripts && npm install && npm run e2e
```

## Web app and Blink (devnet)

`web/` is a Next.js app. **Call it. Back it. Get kalled out.** A public on-chain record of who calls markets right,
with money on it.

| Page | What it does |
|---|---|
| `/` | Hero, live calls (soonest closing first), calls waiting to settle, recent verdicts, top callers |
| `/new` | Build a call as a sentence ("SOL will be above $__ by __"), live preview card, deadline presets |
| `/c/<call>` | The Call Card, bet panel with payout preview, and a panel for every state: open, waiting for price, ready to settle, price window missed, voidable, settled, claimable, claimed. Share panel: copy link, post on X, open as Blink |
| `/u/<address>` | A caller's record: contested W-L, win rate, bond lost, last 20 results, their calls, and unchallenged calls listed apart as "not counted". `/caller/<address>` redirects here |
| `/leaderboard` | Callers with at least 3 contested calls, ranked by wins, then win rate |

The signature element is the **Call Card**: the call as a sentence, the caller's record, the live price against the
target, the pool split and a countdown. After settlement a stamp lands on it: "CALLED IT" or "KALLED OUT" (animated once,
off for reduced motion; the verdict is always words plus an icon, never colour alone). Calls nobody bet against show
"NO CONTEST" and never count on a record.

It reads Pyth's sponsored feed accounts straight from the RPC: no Hermes, no API key. It uses the local IDL
(`web/src/idl/kalled.json`), because the IDL is not published on chain. The UI is presentation only: the program,
IDL, instruction builders, decoders and payout maths are untouched (the bet preview reuses `payoutFor`).

**Quality (final build):** axe finds 0 violations on all pages at desktop and 375px; Lighthouse on the call page (mobile profile) scores performance 93 to 96, accessibility 100, best practices 100. The call page is rendered on the server and cached for 10 seconds, so the card is in the first paint and the browser keeps it fresh after that.

**Design system:** one token file, `web/src/lib/tokens.ts`, generates the site's CSS variables and the share-image colours, so a colour or radius is changed in one place. Controls are branded, with no OS menus: a keyboard-operable asset dropdown (ETH visibly disabled with a "soon" tag), an Above (green, up arrow) / Below (purple, down arrow) segmented control, a `$` price field that formats thousands as you type, and shared chips and inputs. One rule for colour: above/up is green, below/down is purple, and red is only for "kalled out" verdicts and errors. Interactive controls use a stronger border, `controlBorder` `#61619C` (the card border `#24243A` lifted at the same hue and saturation to 3:1 or better on the page, cards and hover fill); card and section edges keep `#24243A`. Big figures are Space Grotesk; JetBrains Mono is only for small data.

**Brand:** artwork is in `web/public/brand/`. The header logo lives in one file, `web/src/components/Logo.tsx`
(wordmark on normal screens, the square mark under 480px). Favicon and Apple touch icon come from `/brand`.
Fonts: Space Grotesk, Inter and JetBrains Mono through `next/font`. Palette (checked against WCAG AA): background
`#08080D`, surface `#111118`, purple `#9945FF`, green `#14F195` (with the caller, wins), red `#FF4D6D` (wrong verdicts
and errors only); the purple-to-green gradient is used only on the logo, the pool bar, the win-rate ring and one hero line.

```bash
cd web && npm install && npm run build && npm start     # http://localhost:3000
```

Env (all optional, see `web/.env.example`; copy it to `web/.env.local`, never commit real keys):
- `NEXT_PUBLIC_SOLANA_RPC_URL`: devnet RPC. Falls back to the public `https://api.devnet.solana.com`, which is
  rate-limited and often slow; use a dedicated devnet RPC for anything real. It is sent to the browser, so use a key
  restricted to devnet or your domain.
- `NEXT_PUBLIC_SITE_URL`: the public https URL, used when building Blink links.

**Blink / Solana Actions:** `GET /actions.json` maps `/c/*` to `/api/actions/bet/*`. `GET /api/actions/bet/<call>`
returns the action (title, card image, "0.01 SOL with / against" buttons and a custom amount); `POST` returns an
unsigned bet transaction. Try it on devnet: `https://dial.to/?action=solana-action:<site>/api/actions/bet/<call>&cluster=devnet`.

**Share images:** `/api/icon?call=<call>` is the 600x600 Blink card and `/c/<call>/opengraph-image` (also the Twitter card)
is the 1200x630 image. Both show the call sentence, the caller's record, the pool split, and the time left or the verdict
stamp. If the chain is slow they fall back to a brand card, and they never print a record they could not load.

Tests against real devnet (need `~/.config/kalled/` keys and a running server):

```bash
cd web && npx tsx e2e/check.ts      # 61 checks: decoders on a live call, every instruction simulated on the real program,
                                    # payout preview vs hand-worked amounts, call states, records, leaderboard, errors
npx tsx e2e/ui.ts                   # Chrome: create, validation, bet, Blink bet, settle, claim, records (about 7 min)
npx tsx e2e/ui-fixes.ts             # Chrome: exact claim sentence, error banners clearing (about 5 min)
npx tsx e2e/builder.ts              # drives the branded controls: keyboard, colours, thousands separators, caret, no truncation
npx tsx e2e/sweep.ts                # every page at desktop and 375px: no native controls, no big mono text, red only for verdicts/errors, above/below colours, 3:1 on every control, no sideways overflow
npx tsx e2e/a11y.ts                 # axe-core scan of every page at desktop and 375px (axe-core installed outside the repo)
npx tsx e2e/shots.ts                # screenshots of every page at desktop and 375px
```

### Assets: SOL and BTC now, ETH coming soon

New calls can be made on SOL and BTC. ETH is shown as "coming soon" and cannot be selected. Reason: calls settle with
a Pyth price published within 5 minutes after the deadline, and the sponsored devnet ETH feed updated only every few
minutes (one reading was 282 s old, against SOL at 6 s and BTC at 44 s). An ETH call could therefore often miss its
settle window and sit unsettled until it can be voided after 24 hours. ETH goes live once it has a faster price
source (a Hermes key or our own posted updates). Existing ETH calls still display. This is a web UI limit only; the
program accepts ETH.

## Run it

Needs Rust, Solana CLI (Agave 4.x) and Anchor 1.2.x.

```bash
anchor build                      # builds target/deploy/kalled.so and the IDL
cd programs/kalled && cargo test  # 20 tests, run in LiteSVM, no network needed
```

Tests run the compiled program in [LiteSVM](https://github.com/LiteSVM/litesvm) with a controllable clock and
planted Pyth price accounts, so deadlines, stale prices and settlement are tested without waiting.

Deploy (devnet, needs a funded keypair outside the repo):

```bash
solana config set --url devnet --keypair ~/.config/kalled/deploy-keypair.json
anchor deploy --provider.cluster devnet
```

## Known limits (honest list)

- Only challenged calls count toward the record, but "challenged" is any AGAINST stake of at least 0.001 SOL.
  A caller could stake AGAINST their own call from a second wallet. The stake flows back to the caller on a win,
  so this costs almost nothing. Real sybil resistance (a minimum AGAINST pool, or weighting the record by pool
  size) is not built. Read a record together with the size of the pools it was won against.
- Floor division leaves at most a few lamports of dust per call in the call account.
- Not audited. Devnet only. No web app or Blinks yet.
