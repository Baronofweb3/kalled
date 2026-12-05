// Server-only: the brand mark as a data URI for generated images (satori accepts <img src="data:image/svg+xml...">).
import { readFile } from "node:fs/promises";
import path from "node:path";

let cached: string | null = null;
export async function markDataUri(): Promise<string | null> {
  if (cached) return cached;
  try {
    const b = await readFile(path.join(process.cwd(), "public", "brand", "kalled-mark.svg"));
    return (cached = `data:image/svg+xml;base64,${b.toString("base64")}`);
  } catch { /* not on disk in this runtime: fetch it from the site itself */ }
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  if (base) {
    try {
      const r = await fetch(`${base}/brand/kalled-mark.svg`);
      if (r.ok) return (cached = `data:image/svg+xml;base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`);
    } catch { /* fall through */ }
  }
  return null;
}
