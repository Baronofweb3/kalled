"use client";
import Link from "next/link";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/chain";

export default function Header() {
  const w = useWallet();
  return (
    <header className="top">
      <Link href="/" className="brand">KALLED</Link>
      <nav>
        <Link href="/new">Make a call</Link>
        {w.publicKey && <Link href={`/caller/${w.publicKey.toBase58()}`}>My record</Link>}
      </nav>
      <span className="spacer" />
      <span className="tag">devnet</span>
      {w.publicKey ? (
        <button className="ghost" onClick={w.disconnect} title="Disconnect">{short(w.publicKey)}</button>
      ) : (
        <button onClick={() => w.connect().catch(() => {})} disabled={w.busy}>
          {w.hasPhantom ? "Connect Phantom" : "Get Phantom"}
        </button>
      )}
    </header>
  );
}
