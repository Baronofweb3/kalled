"use client";
// Minimal Phantom connection: no wallet-adapter bundle. Phantom injects window.phantom.solana.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { RPC_URL, buildTx, sendSignedResilient } from "./chain";

let conn: Connection | null = null;
export const getConn = () => (conn ??= new Connection(RPC_URL, "confirmed"));

type PhantomProvider = {
  isPhantom?: boolean; publicKey?: PublicKey | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: PublicKey }>;
  disconnect(): Promise<void>;
  signTransaction(tx: any): Promise<any>;
  on?(ev: string, cb: (...a: any[]) => void): void;
};
const phantom = (): PhantomProvider | null => {
  if (typeof window === "undefined") return null;
  const w = window as any;
  const p = w.phantom?.solana ?? w.solana;
  return p?.isPhantom ? p : null;
};

interface Ctx {
  publicKey: PublicKey | null; hasPhantom: boolean; busy: boolean;
  connect(): Promise<void>; disconnect(): Promise<void>;
  /** Sign with Phantom, send through our RPC, wait for confirmation. Returns the signature. */
  send(ixs: TransactionInstruction[]): Promise<string>;
}
const WalletCtx = createContext<Ctx | null>(null);
export const useWallet = () => useContext(WalletCtx)!;

export function WalletProvider({ children }: { children: ReactNode }) {
  const [publicKey, setPk] = useState<PublicKey | null>(null);
  const [hasPhantom, setHas] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Phantom may inject a moment after load.
    let tries = 0;
    const t = setInterval(() => {
      const p = phantom();
      if (p) {
        setHas(true); clearInterval(t);
        p.connect({ onlyIfTrusted: true }).then((r) => setPk(new PublicKey(r.publicKey.toBase58()))).catch(() => {});
        p.on?.("accountChanged", (k: PublicKey | null) => setPk(k ? new PublicKey(k.toBase58()) : null));
        p.on?.("disconnect", () => setPk(null));
      } else if (++tries > 20) clearInterval(t);
    }, 150);
    return () => clearInterval(t);
  }, []);

  const connect = useCallback(async () => {
    const p = phantom();
    if (!p) { window.open("https://phantom.app/download", "_blank"); return; }
    setBusy(true);
    try { setPk(new PublicKey((await p.connect()).publicKey.toBase58())); } finally { setBusy(false); }
  }, []);
  const disconnect = useCallback(async () => { await phantom()?.disconnect(); setPk(null); }, []);

  const send = useCallback(async (ixs: TransactionInstruction[]) => {
    const p = phantom();
    if (!p || !publicKey) throw new Error("Connect your wallet first.");
    const c = getConn();
    const { tx, blockhash, lastValidBlockHeight } = await buildTx(c, publicKey, ixs);
    const signed = await p.signTransaction(tx);
    const sig = await sendSignedResilient(c, signed.serialize());
    const res = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (res.value.err) throw new Error("Transaction failed: " + JSON.stringify(res.value.err));
    return sig;
  }, [publicKey]);

  const value = useMemo(() => ({ publicKey, hasPhantom, busy, connect, disconnect, send }),
    [publicKey, hasPhantom, busy, connect, disconnect, send]);
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}
