"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/chain";
import Logo from "./Logo";

export default function Header() {
  const w = useWallet();
  const path = usePathname();
  const cur = (href: string) => (path === href || (href !== "/" && path.startsWith(href)) ? ("page" as const) : undefined);
  return (
    <header className="top">
      <Logo />
      <nav className="nav" aria-label="Main">
        <Link href="/new" aria-current={cur("/new")}>Make a call</Link>
        <Link href="/leaderboard" aria-current={cur("/leaderboard")}>Leaderboard</Link>
        {w.publicKey && <Link href={`/u/${w.publicKey.toBase58()}`} aria-current={cur("/u")}>My record</Link>}
      </nav>
      <span className="spacer" />
      <span className="badge" title="This app runs on Solana devnet with play money">devnet</span>
      {w.publicKey ? (
        <button className="ghost mono" onClick={w.disconnect} aria-label={`${short(w.publicKey)}, connected wallet. Disconnect`}>{short(w.publicKey)}</button>
      ) : (
        <button onClick={() => w.connect().catch(() => {})} disabled={w.busy}>{w.hasPhantom ? "Connect Phantom" : "Get Phantom"}</button>
      )}
    </header>
  );
}
