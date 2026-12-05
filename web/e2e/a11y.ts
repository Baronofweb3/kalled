// WCAG 2.x A/AA scan with axe-core on every page at desktop and 375px, using real devnet data and a stand-in wallet.
// axe-core is installed outside the repo:  AXE=~/.cache/kalled-tools/node_modules/axe-core/axe.min.js
//   BASE=http://localhost:3000 tsx e2e/a11y.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { Connection, Keypair } from "@solana/web3.js";
import * as K from "../src/lib/chain";

const BASE = process.env.BASE ?? "http://localhost:3000";
const AXE = readFileSync(process.env.AXE ?? join(homedir(), ".cache", "kalled-tools", "node_modules", "axe-core", "axe.min.js"), "utf8");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config", "kalled", "deploy-keypair.json"), "utf8"))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<X>(f: () => Promise<X>, n = 6): Promise<X> { for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1500 * i); } } }

async function main() {
  const calls = await retry(() => K.listCalls(new Connection(K.RPC_URL, "confirmed")));
  const find = (o: string) => calls.find((c) => K.outcomeOf(c) === o);
  const open = calls.find((c) => c.status === K.Status.Open && c.deadline > Date.now() / 1000 + 300);
  const A = (c?: K.CallData) => c && `/c/${c.address.toBase58()}`;
  const pages: [string, string | undefined][] = [
    ["home", "/"], ["new", "/new"], ["leaderboard", "/leaderboard"], ["call-open", A(open)], ["call-calledit", A(find("right"))],
    ["call-kalledout", A(find("wrong"))], ["call-unchallenged", A(find("unchallenged"))], ["record", `/u/${key.publicKey.toBase58()}`],
  ];
  const stub = `(() => { const pub = ${JSON.stringify(key.publicKey.toBase58())};
    window.phantom = { solana: { isPhantom: true, publicKey: null, async connect() { this.publicKey = { toBase58: () => pub, toString: () => pub }; return { publicKey: this.publicKey }; }, async disconnect() {}, on() {}, async signTransaction(t) { return t; } } }; })();`;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  let total = 0;
  for (const [vp, w, h] of [["desktop", 1280, 900], ["mobile", 375, 812]] as const) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(stub);
    const page = await ctx.newPage(); page.setDefaultTimeout(30000);
    for (const [name, path] of pages) {
      if (!path) { console.log(`SKIP ${vp} ${name}: no devnet data for this state`); continue; }
      await page.goto(BASE + path);
      await page.waitForFunction(() => !document.querySelector(".skel"), null, { timeout: 45000 }).catch(() => console.log("  (still loading)", name));
      await sleep(1200); // stamp animation done
      await page.evaluate(AXE);
      const res: any = await page.evaluate(() => (window as any).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } }));
      const v = res.violations as any[];
      total += v.length;
      console.log(`${v.length === 0 ? "PASS" : "FAIL"} ${vp} ${name}: ${v.length} violation${v.length === 1 ? "" : "s"}, ${res.passes.length} rules passed`);
      for (const x of v) console.log(`   - [${x.impact}] ${x.id}: ${x.help} (${x.nodes.length} node${x.nodes.length === 1 ? "" : "s"}) e.g. ${x.nodes[0].target.join(" ")}\n       ${String(x.nodes[0].failureSummary ?? "").split("\n").slice(0, 2).join(" | ").slice(0, 200)}`);
    }
    await ctx.close();
  }
  await browser.close();
  console.log(total ? `\n${total} violations` : "\nno violations");
  process.exit(total ? 1 : 0);
}
main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
