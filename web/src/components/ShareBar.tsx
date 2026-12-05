"use client";
import { useEffect, useState } from "react";

export default function ShareBar({ address, text }: { address: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const [loc, setLoc] = useState({ url: "", origin: "" }); // filled after mount so the server HTML and first render match
  useEffect(() => setLoc({ url: window.location.href, origin: window.location.origin }), []);
  const { url, origin } = loc;
  const blink = `https://dial.to/?action=${encodeURIComponent(`solana-action:${origin}/api/actions/bet/${address}`)}&cluster=devnet`;
  const tweet = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked: the link is in the address bar */ }
  }
  return (
    <section className="card" aria-label="Share this call">
      <div className="label">Share</div>
      <div className="stack">
        <button type="button" className="ghost" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>
        <a className="btn ghost" href={tweet} target="_blank" rel="noreferrer">Post on X</a>
        <a className="btn ghost" href={blink} target="_blank" rel="noreferrer">Open as Blink (devnet)</a>
      </div>
      <span className="sr-only" role="status">{copied ? "Link copied to clipboard" : ""}</span>
    </section>
  );
}
