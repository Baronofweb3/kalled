// Drives the branded controls on /new in real Chrome and photographs their states (desktop and 375px).
//   BASE=http://localhost:3000 OUT=<dir> tsx e2e/builder.ts
import { readFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { Keypair } from "@solana/web3.js";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? join(homedir(), ".config", "kalled", "shots", "after"); mkdirSync(OUT, { recursive: true });
const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", "deploy-keypair.json"), "utf8"))));
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stub = `(() => { const pub = ${JSON.stringify(key.publicKey.toBase58())}; window.phantom = { solana: { isPhantom: true, publicKey: null, async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; }, async disconnect() {}, on() {}, async signTransaction(t) { return t; } } }; })();`;
const rgb = (p: Page, sel: string) => p.locator(sel).first().evaluate((el: Element) => getComputedStyle(el).color);
const GREEN = "rgb(20, 241, 149)", PURPLE_TEXT = "rgb(181, 139, 255)";

async function run(vp: string, w: number, h: number, dpr: number, browser: any) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await ctx.addInitScript(stub);
  const p = await ctx.newPage(); p.setDefaultTimeout(30000);
  await p.goto(`${BASE}/new`);
  await p.waitForFunction(() => /\$\d/.test(document.querySelector(".pricebox b")?.textContent ?? ""), null, { timeout: 45000 }).catch(() => {});
  const tag = (m: string) => `${vp}: ${m}`;

  // fonts: the builder's words and numbers are Space Grotesk, never mono
  const fam = await p.evaluate(() => ["#target", "#bond", ".b-word", ".b-time", ".lb-btn", ".seg2-opt"].map((s) => [s, getComputedStyle(document.querySelector(s)!).fontFamily.split(",")[0]]));
  ok(fam.every((x: string[]) => /Space Grotesk/.test(x[1])), tag(`builder text is Space Grotesk (${fam.map((x: string[]) => `${x[0]}:${x[1].replace(/"/g, "")}`).join(" ")})`));
  await p.screenshot({ path: join(OUT, `${vp}-new-default.png`), fullPage: true });

  // asset dropdown: branded list, ETH visibly disabled with a "soon" tag, not choosable, full keyboard support
  const cb = p.getByRole("combobox", { name: /Asset/ });
  await cb.click();
  ok(await p.getByRole("listbox").isVisible() && (await p.getByRole("option").count()) === 3, tag("asset dropdown opens as a branded list of 3 options"));
  const eth = p.getByRole("option", { name: /ETH/ });
  ok((await eth.getAttribute("aria-disabled")) === "true" && /soon/i.test((await eth.textContent()) ?? ""), tag("ETH is disabled and tagged 'soon'"));
  await p.screenshot({ path: join(OUT, `${vp}-new-dropdown.png`) });
  await eth.click({ force: true });
  ok(/SOL/.test((await cb.textContent()) ?? ""), tag("clicking ETH changes nothing"));
  await p.keyboard.press("Escape").catch(() => {});
  await cb.focus(); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter");
  ok(/BTC/.test((await cb.textContent()) ?? ""), tag("keyboard: arrows and Enter choose BTC"));

  // direction: filled/outlined segmented control, above = green, below = purple
  const dir = p.getByRole("radiogroup", { name: "Direction" });
  ok((await dir.getByRole("radio", { name: "Above" }).getAttribute("aria-checked")) === "true", tag("Above is selected by default"));
  await p.locator("#target").fill("56"); await p.locator("#target").blur();
  ok((await rgb(p, "#target")) === GREEN && (await rgb(p, ".sentence .dir")) === GREEN && (await rgb(p, ".sentence .tgt")) === GREEN, tag("above: target field, word and price are green"));
  await dir.getByRole("radio", { name: "Below" }).click();
  ok((await rgb(p, "#target")) === PURPLE_TEXT && (await rgb(p, ".sentence .dir")) === PURPLE_TEXT && (await rgb(p, ".sentence .tgt")) === PURPLE_TEXT, tag("below: target field, word and price are purple"));
  const hl = await p.locator(".sentence .tgt").first().evaluate((el: Element) => getComputedStyle(el).backgroundImage + getComputedStyle(el).backgroundColor);
  ok(/none/.test(hl) && /rgba\(0, 0, 0, 0\)/.test(hl), tag("no highlight block behind the target price"));
  await dir.getByRole("radio", { name: "Below" }).focus(); await p.keyboard.press("ArrowLeft");
  ok((await dir.getByRole("radio", { name: "Above" }).getAttribute("aria-checked")) === "true", tag("keyboard: arrow key moves the direction"));
  await dir.getByRole("radio", { name: "Below" }).click();
  await p.locator("#target").fill("");

  // price field: separators while typing, caret stays put mid-edit, never truncated, "$" inside the field
  const t = p.locator("#target");
  await t.click(); await t.pressSequentially("97500.5");
  ok((await t.inputValue()) === "97,500.5", tag(`typing 97500.5 shows ${await t.inputValue()}`));
  await t.fill(""); await t.pressSequentially("1234567");
  await t.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3)); // after "1,2"
  await t.pressSequentially("98");
  ok((await t.inputValue()) === "129,834,567", tag(`caret stays mid-number: typing 98 after "1,2" gives ${await t.inputValue()}`));
  await t.fill(""); await t.pressSequentially("100000.00");
  const clip = await t.evaluate((el: HTMLInputElement) => ({ sw: el.scrollWidth, cw: el.clientWidth, v: el.value }));
  ok(clip.sw <= clip.cw + 1 && clip.v === "100,000.00", tag(`full price visible, not truncated: "$${clip.v}" (${clip.sw}px in ${clip.cw}px)`));
  ok((await p.locator(".ibox-p").first().textContent()) === "$", tag("the $ sits inside the field"));
  await p.getByRole("button", { name: "Use current price" }).click();
  const live = (await p.locator(".pricebox b").first().textContent()) ?? "";
  const filled = (await t.inputValue()).replace(/,/g, "");
  ok(Math.abs(Number(filled) - Number(live.replace(/[$,]/g, ""))) < 0.01, tag(`"Use current price" fills the live price (${filled} vs ${live})`));
  await p.screenshot({ path: join(OUT, `${vp}-new-below-btc.png`), fullPage: true });

  // deadline + bond controls share one look; custom deadline has no native date picker
  await p.getByRole("button", { name: "Custom", exact: true }).click();
  ok(await p.locator("#custom-amt").isVisible() && (await p.locator("input[type=datetime-local], input[type=date], input[type=time]").count()) === 0, tag("custom deadline is branded (no native date picker)"));
  await p.locator("#custom-amt").fill("1");
  await p.getByRole("radio", { name: "min", exact: true }).click();
  await p.locator("#bond").fill("0.05");
  await p.getByRole("button", { name: /^Lock .* SOL and post call$/ }).click();
  ok(await p.getByText("at least 2 minutes from now").isVisible() && await p.getByText("The bond must be at least 0.1 SOL.").isVisible(), tag("inline validation shows for deadline and bond"));
  await p.screenshot({ path: join(OUT, `${vp}-new-errors.png`), fullPage: true });

  // the same radius / border / focus ring on every control
  const look = await p.evaluate(() => {
    const sels = [".lb-btn", ".ibox", ".seg2-opt", ".b-row .chip"];
    return sels.map((sel) => { const c = getComputedStyle(document.querySelector(sel) as HTMLElement); return { r: c.borderRadius, b: c.borderTopWidth }; });
  });
  ok(look[0].r === look[1].r && look[1].r === look[2].r && look[0].b === look[1].b && look[1].b === look[2].b, tag(`dropdown, input and segmented share radius/border (${look[0].r}, ${look[0].b})`));
  await t.focus();
  const ring = await p.locator(".ibox").first().evaluate((el: Element) => { const c = getComputedStyle(el); return c.outlineStyle + " " + c.outlineWidth + " " + c.outlineColor; });
  ok(/solid 2px rgb\(181, 139, 255\)/.test(ring), tag(`focus ring is purple (${ring})`));
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  await run("desktop", 1280, 900, 1, browser);
  await run("mobile", 375, 812, 2, browser);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
