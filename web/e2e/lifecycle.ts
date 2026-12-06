// One lifecycle on every page, the home sections, records and leaderboard rules, and server-rendered first paint,
// checked against the real calls on devnet.   BASE=http://localhost:3000 tsx e2e/lifecycle.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { Connection, Keypair } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const BASE = process.env.BASE ?? "http://localhost:3000";
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", f), "utf8"))));
const deploy = load("deploy-keypair.json"), demo = load("demo-bettor.json");
const EC7N = "EC7NHNeaLtaY7kgNzx4mNY1r1BTBgbi1Eht7TJtboTC6", AAGS = "AAgSKnL1fFW5HQGEvrSXKt7YunhfRbiUREVkeGmwZHb3"; // two wallets that are not ours
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 6): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
const stub = (k: Keypair) => `(() => { const pub = ${JSON.stringify(k.publicKey.toBase58())}; window.phantom = { solana: { isPhantom: true, publicKey: null, async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; }, async disconnect() {}, on() {}, async signTransaction(t) { throw new Error("User rejected the request."); } } }; })();`;
const ready = (p: Page) => p.waitForFunction(() => !document.querySelector(".skel"), null, { timeout: 45000 }).catch(() => {});

// reads every section on the home page: heading text -> chip text of each card under it
const HOME_SCAN = `(() => {
  const out = { sections: {}, cards: [] };
  document.querySelectorAll("main .section").forEach((s) => {
    const name = (s.querySelector("h2")?.textContent || "").trim(); const grid = s.nextElementSibling;
    out.sections[name] = grid && grid.classList.contains("grid") ? Array.from(grid.querySelectorAll(".ticket .state")).map((x) => (x.textContent || "").trim()) : [];
  });
  document.querySelectorAll(".ticket").forEach((t) => {
    out.cards.push({ chip: (t.querySelector(".state")?.textContent || "").trim(), ks: Array.from(t.querySelectorAll(".k")).map((k) => (k.textContent || "").trim()) });
  });
  const fold = document.querySelector("details.fold");
  out.fold = fold ? { open: fold.open, summary: (fold.querySelector("summary")?.textContent || "").trim(), chips: Array.from(fold.querySelectorAll(".ticket .state")).map((x) => (x.textContent || "").trim()) } : null;
  return out;
})()`;

async function main() {
  const conn = new Connection(K.RPC_URL, "confirmed");
  const calls = await retry(() => K.listCalls(conn));
  const chainNow = Math.floor(Date.now() / 1000);

  // ---- first paint: the server sends real content, not an empty shell ----
  const get = async (path: string) => { for (let i = 0; i < 4; i++) { const t = await (await fetch(BASE + path)).text(); if (/class="ticket|<table|Contested wins/.test(t)) return t; await sleep(2500); } return await (await fetch(BASE + path)).text(); };
  const home = await get("/"), lb = await get("/leaderboard"), rec = await get(`/u/${EC7N}`);
  ok(/Live calls/.test(home) && /class="ticket/.test(home) && /How it works/.test(home), "home: the server-rendered HTML already contains the calls and How it works");
  ok(/<table/.test(lb) && /\/u\//.test(lb), "leaderboard: the server-rendered HTML already contains the table");
  ok(/Contested wins/.test(rec) && /class="ticket/.test(rec), "record: the server-rendered HTML already contains the record and its calls");

  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await ctx.addInitScript(stub(deploy));
  const p = await ctx.newPage(); p.setDefaultTimeout(30000);
  const errs: string[] = []; p.on("pageerror", (e) => errs.push(String(e)));

  // ---- home ----
  await p.goto(BASE + "/"); await ready(p); await sleep(800);
  const h: any = await p.evaluate(HOME_SCAN);
  const live = h.sections["Live calls"] ?? [];
  ok(live.every((c: string) => c.startsWith("Open")), `home: "Live calls" shows only open calls (${live.length} shown, all "Open")`);
  const pastDeadline = h.cards.filter((c: any) => !c.chip.startsWith("Open"));
  ok(pastDeadline.length > 0 && pastDeadline.every((c: any) => !c.ks.includes("Price now") && !c.ks.includes("Right if")), `home: none of the ${pastDeadline.length} past-deadline cards shows "Price now" or "Right if"`);
  ok(!!h.fold && h.fold.open === false && /Missed, refunded and unchallenged calls/.test(h.fold.summary), `home: missed, refunded and unchallenged calls sit in a collapsed, labelled section ("${h.fold?.summary}")`);
  await p.locator("details.fold > summary").click(); await sleep(400);
  const h2: any = await p.evaluate(HOME_SCAN);
  const allowed = /^(Unsettled, price window missed|Refunded|Unchallenged, refunded)/;
  ok(h2.fold.open && h2.fold.chips.length > 0 && h2.fold.chips.every((c: string) => allowed.test(c)), `home: the collapsed section holds only missed/refunded/unchallenged calls (${h2.fold.chips.length}): ${[...new Set(h2.fold.chips)].join(" | ")}`);
  const verdictChips = h2.sections["Recent verdicts"] ?? [];
  ok(verdictChips.every((c: string) => /^Settled, (called it|kalled out)/.test(c)), `home: "Recent verdicts" holds only called-it / kalled-out calls (${verdictChips.length})`);
  const steps = await p.locator(".how li").allTextContents();
  ok(steps.length === 3 && /Call a price/.test(steps[0]) && /take a side/.test(steps[1]) && /Pyth settles it/.test(steps[2]) && (await p.getByText("means a call that turned out wrong").isVisible()), "home: a three-step How it works strip and a one-line explanation of kalled out");

  // ---- one label per state: the same words on the card and on the call page ----
  const missed = calls.filter((c) => c.status === K.Status.Open && chainNow > c.deadline + 300 && chainNow < c.deadline + 86_400 && c.caller.equals(deploy.publicKey)).sort((a, b) => b.deadline - a.deadline);
  ok(missed.length > 0, `there are ${missed.length} missed (unsettled) calls from the deploy wallet to test with`);
  const m = missed[0], mAddr = m.address.toBase58();
  await p.goto(`${BASE}/c/${mAddr}`); await ready(p); await sleep(800);
  const pageChip = ((await p.locator(".ticket .state").first().textContent()) ?? "").trim();
  ok(pageChip === "Unsettled, price window missed", `call page chip says exactly "${pageChip}", the same words as the home card`);
  const body = (await p.locator("main").innerText());
  ok(!/Price now|Right if/.test(body), "call page: a past-deadline call shows no 'Price now' and no 'Right if'");
  ok(/Nobody settled in time\. Everyone can refund from .*UTC/.test(body), "call page: says 'Nobody settled in time. Everyone can refund from [date and time]'");
  ok((await p.getByRole("button", { name: /^Refund/ }).count()) === 0, "call page: no Refund button before the refund time");

  // ---- the Refund button, with the page's clock moved two days forward (the program still enforces the real 24 hours) ----
  const ctx2 = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await ctx2.addInitScript(stub(deploy));
  await ctx2.route(/api\.devnet\.solana\.com/, async (route) => {
    const body = route.request().postData() ?? "";
    if (!body.includes("getBlockTime")) return route.continue();
    const res = await route.fetch(); const j = await res.json();
    if (typeof j.result === "number") j.result += 2 * 86_400;
    return route.fulfill({ response: res, body: JSON.stringify(j) });
  });
  const q = await ctx2.newPage(); q.setDefaultTimeout(30000);
  await q.goto(`${BASE}/c/${mAddr}`); await ready(q); await sleep(1500);
  const btn = q.getByRole("button", { name: /^Refund [\d.]+ SOL$/ });
  await btn.first().waitFor({ timeout: 30000 }).catch(() => {}); // the shifted clock reaches the page a moment after it loads
  ok(/Everyone can refund now/.test(await q.locator("main").innerText()) && (await btn.count()) === 1, `call page: once refundable, "Everyone can refund now" and a Refund button with the exact amount ("${await btn.first().textContent().catch(() => "-")}")`);
  await btn.click().catch(() => {});
  const shown = await q.locator(".msg").first().textContent({ timeout: 40000 }).catch(() => "");
  ok(/cancelled|only be voided 24 hours/i.test(shown ?? "") && !/custom program error|InstructionError|0x17/.test(shown ?? ""), `call page: the Refund button reports in plain English ("${(shown ?? "").trim().slice(0, 90)}")`);
  await ctx2.close();

  // ---- records ----
  const rec1 = await ctx.newPage(); rec1.setDefaultTimeout(30000); await rec1.goto(`${BASE}/u/${EC7N}`); await ready(rec1); await sleep(800);
  ok(/^Last result$/.test(((await rec1.locator("main h2").filter({ hasText: /^(Last|Results)/ }).first().textContent()) ?? "").trim()), "record with one result: the heading reads 'Last result', not 'Last 1 results'");
  const zeroFont = await rec1.locator(".stat .n .zero").first().evaluate((el: Element) => getComputedStyle(el).fontFamily).catch(() => "");
  ok(/JetBrains/.test(zeroFont), `record: the zero in "0W–1L" is set in the dotted-zero font (${zeroFont.split(",")[0]})`);
  const statLabels = await rec1.locator(".stat .l").allTextContents();
  ok(statLabels.some((t) => /unsettled \(refundable\)/.test(t)), "record: the header shows 'N unsettled (refundable)'");
  await rec1.goto(`${BASE}/u/${AAGS}`); await ready(rec1);
  ok(/^Results$/.test(((await rec1.locator("main h2").filter({ hasText: /^(Last|Results)/ }).first().textContent()) ?? "").trim()), "record with no results: the heading reads 'Results'");
  await rec1.goto(`${BASE}/u/${deploy.publicKey.toBase58()}`); await ready(rec1); await sleep(600);
  ok(/^Last \d+ results$/.test(((await rec1.locator("main h2").filter({ hasText: /^(Last|Results)/ }).first().textContent()) ?? "").trim()), "record with many results: 'Last N results'");
  const unsettledN = Number((await rec1.locator(".stat").filter({ hasText: /unsettled/ }).locator(".n").first().textContent())?.replace(/\D/g, "") ?? "0");
  const expectMissed = calls.filter((c) => c.caller.equals(deploy.publicKey) && c.status === K.Status.Open && chainNow > c.deadline + 300).length;
  ok(unsettledN >= expectMissed - 1 && unsettledN <= expectMissed + 1, `record: unsettled count matches the chain (${unsettledN} shown, ${expectMissed} unsettled on chain)`);
  ok(await rec1.getByText("automated test wallet").isVisible(), "record: a test wallet's page says it is an automated test wallet");

  // ---- leaderboard ----
  const lbp = await ctx.newPage(); lbp.setDefaultTimeout(30000); await lbp.goto(BASE + "/leaderboard"); await ready(lbp); await sleep(600);
  const table = (await lbp.locator("table").innerText().catch(() => "")) + "";
  ok(!table.includes("9bYk…uqZF") && !table.includes("Gibq…78xE"), "leaderboard: our two test wallets are left off");
  ok(table.includes("EC7N…oTC6") && /provisional/.test(table), "leaderboard: a caller with 1 contested call is listed, labelled provisional");
  const firstRank = ((await lbp.locator("tbody tr").first().locator("td").first().textContent()) ?? "").trim();
  ok(firstRank === "–", `leaderboard: provisional callers carry no rank number ("${firstRank}")`);
  ok(await lbp.getByText("automated tests are left off this board").isVisible(), "leaderboard: a footnote says test wallets are excluded");

  ok(errs.length === 0, `no uncaught page errors${errs.length ? ": " + errs.slice(0, 2).join(" | ") : ""}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
