// Site-wide design rules, checked in the browser on every page at desktop and 375px:
//  - no native form controls (selects, number/date/time/checkbox/radio/range inputs)
//  - no large text set in the mono font (mono is for small data only)
//  - red only for "kalled out" verdicts and errors
//  - above = green, below = purple on every call sentence
//  - nothing overflows sideways on a phone
//   BASE=http://localhost:3000 tsx e2e/sweep.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { Connection, Keypair } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const BASE = process.env.BASE ?? "http://localhost:3000";
const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", "deploy-keypair.json"), "utf8"))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 6): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }
const stub = `(() => { const pub = ${JSON.stringify(key.publicKey.toBase58())}; window.phantom = { solana: { isPhantom: true, publicKey: null, async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; }, async disconnect() {}, on() {}, async signTransaction(t) { return t; } } }; })();`;

// Non-text contrast (WCAG 1.4.11) for interactive controls. Written as a string so the test bundler does not rewrite it.
const CONTROL_CONTRAST = String.raw`(() => {
  const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(",").map((x) => parseFloat(x)); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const behind = (el) => { let n = el.parentElement; while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) return c; n = n.parentElement; } return parse(getComputedStyle(document.body).backgroundColor); };
  const bad = [];
  document.querySelectorAll("button, a.btn, .ibox, [role=combobox], [role=radio], .chip, .seg").forEach((el) => {
    const cs = getComputedStyle(el);
    if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.classList.contains("is-disabled") || cs.display === "none" || cs.visibility === "hidden") return;
    if (el.closest(".seg") && !el.classList.contains("seg")) return; // the options sit inside the outlined group
    const out = behind(el), fill = parse(cs.backgroundColor), bc = parse(cs.borderTopColor), bw = parseFloat(cs.borderTopWidth);
    const filled = fill && fill.a > 0.9 && ratio(fill, out) >= 3;
    const bordered = bw > 0 && bc && bc.a > 0.9 && ratio(bc, out) >= 3 && (!fill || fill.a < 0.9 || ratio(bc, fill) >= 3);
    if (!filled && !bordered) bad.push((el.className || el.tagName) + " border " + cs.borderTopColor + " on " + (out ? "rgb(" + out.r + "," + out.g + "," + out.b + ")" : "?") + " = " + (bc && out ? ratio(bc, out).toFixed(2) : "none") + ":1 \"" + (el.textContent || "").trim().slice(0, 18) + "\"");
  });
  return bad;
})()`;

async function main() {
  const calls = await retry(() => K.listCalls(new Connection(K.RPC_URL, "confirmed")));
  const find = (o: string) => calls.find((c) => K.outcomeOf(c) === o);
  const open = calls.find((c) => c.status === K.Status.Open && c.deadline > Date.now() / 1000 + 300);
  const A = (c?: K.CallData) => c && `/c/${c.address.toBase58()}`;
  const pages: [string, string | undefined][] = [
    ["home", "/"], ["new", "/new"], ["leaderboard", "/leaderboard"], ["call-open", A(open)], ["call-calledit", A(find("right"))],
    ["call-kalledout", A(find("wrong"))], ["call-unchallenged", A(find("unchallenged"))], ["record", `/u/${key.publicKey.toBase58()}`],
  ];
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  let bad = 0;
  for (const [vp, w, h] of [["desktop", 1280, 900], ["mobile", 375, 812]] as const) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(stub);
    const page = await ctx.newPage(); page.setDefaultTimeout(30000);
    for (const [name, path] of pages) {
      if (!path) { console.log(`SKIP ${vp} ${name}`); continue; }
      await page.goto(BASE + path);
      await page.waitForFunction(() => !document.querySelector(".skel"), null, { timeout: 45000 }).catch(() => {});
      await sleep(1200);
      const r = await page.evaluate(() => {
        const out: Record<string, string[]> = { native: [], bigMono: [], red: [], dirColour: [], overflow: [], controls: [] };
        document.querySelectorAll("select, input[type=number], input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week], input[type=checkbox], input[type=radio], input[type=range], input[type=color], input[type=file]")
          .forEach((el) => out.native.push(el.tagName.toLowerCase() + ((el as HTMLInputElement).type ? `[${(el as HTMLInputElement).type}]` : "")));
        const RED = "rgb(255, 77, 109)", GREEN = "rgb(20, 241, 149)", PURPLE = "rgb(181, 139, 255)";
        const allowedRed = ".stamp.bad, .stamp.bad *, .err-text, .err-text *, .msg.err, .msg.err *, .tick.l, .tick.l *";
        document.querySelectorAll("body *").forEach((el) => {
          const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") return;
          const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
          if (hasText && /JetBrains/.test(cs.fontFamily) && parseFloat(cs.fontSize) >= 22 && !el.classList.contains("zero")) // the one allowed exception: a single dotted zero set inside Space Grotesk text out.bigMono.push(`${(el as HTMLElement).className || el.tagName} ${cs.fontSize} "${(el.textContent ?? "").trim().slice(0, 24)}"`);
          if ((cs.color === RED && hasText) || cs.backgroundColor === RED) { if (!el.matches(allowedRed)) out.red.push(`${(el as HTMLElement).className || el.tagName} "${(el.textContent ?? "").trim().slice(0, 24)}"`); }
        });
        document.querySelectorAll(".sentence .dir").forEach((el) => {
          const want = (el.textContent ?? "").trim() === "above" ? GREEN : PURPLE;
          if (getComputedStyle(el).color !== want) out.dirColour.push(`"${el.textContent}" is ${getComputedStyle(el).color}`);
        });
        if (document.documentElement.scrollWidth > window.innerWidth + 1) out.overflow.push(`page is ${document.documentElement.scrollWidth}px wide in a ${window.innerWidth}px window`);
        return out;
      });
      r.controls = await page.evaluate(CONTROL_CONTRAST) as string[];
      const n = Object.values(r).reduce((s, a) => s + a.length, 0);
      bad += n;
      console.log(`${n ? "FAIL" : "PASS"} ${vp} ${name}`);
      for (const [k, v] of Object.entries(r)) if (v.length) console.log(`   - ${k}: ${[...new Set(v)].slice(0, 5).join(" | ")}`);
    }
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? `\n${bad} problems` : "\nno problems"); process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
