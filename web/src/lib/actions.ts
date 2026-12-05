// Solana Actions helpers (server side). Spec: https://solana.com/docs/advanced/actions
import { BLOCKCHAIN_ID } from "./chain";

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4",
  "X-Blockchain-Ids": BLOCKCHAIN_ID,
  "Content-Type": "application/json",
};
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });
export const actionError = (message: string, status = 400) => json({ message }, status);
export const options = () => new Response(null, { status: 204, headers: CORS });
export const originOf = (req: Request) => {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return `${proto}://${host}`;
};
