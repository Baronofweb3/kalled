"use client";
import { useEffect, useState } from "react";
import { clusterOffsetSeconds } from "./chain";
import { getConn } from "./wallet";

/**
 * Cluster-corrected "now" in seconds, ticking every second.
 * Pass the server's time as `initial` for server-rendered pages: the first browser render then equals the server HTML.
 * Without it the clock is 0 until mounted (a clock read during render would differ between server and browser and
 * break hydration). Treat 0 as "not ready yet".
 */
export function useClusterNow(initial = 0): number {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(initial);
  useEffect(() => { clusterOffsetSeconds(getConn()).then(setOffset).catch(() => {}); }, []);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now === 0 ? 0 : now + offset;
}

// ---------- shared data for list pages ----------
import { PublicKey } from "@solana/web3.js";
import { listCalls, readPrice, friendlyError, type CallData, type PriceInfo } from "./chain";
import { fromWireCall, fromWirePrice, type WireBoard } from "./wire";
import { buildRecords, type Rec } from "./records";

export interface Board { calls: CallData[]; recs: Map<string, Rec>; prices: Record<number, PriceInfo | null> }

export function boardFromWire(w: WireBoard | null | undefined): Board | null {
  if (!w || !w.calls) return null;
  const calls = w.calls.map(fromWireCall);
  return { calls, recs: buildRecords(calls), prices: { 0: w.prices[0] ? fromWirePrice(w.prices[0]) : null, 1: w.prices[1] ? fromWirePrice(w.prices[1]) : null } };
}

/**
 * All calls on the program, their callers' records, and live SOL/BTC prices. Starts from the server-rendered data (so the
 * first paint is never empty), then refreshes every 30 s in the background without blanking the page.
 * Pass `caller` to load only that wallet's calls.
 */
export function useBoard(initial?: WireBoard | null, caller?: string): { board: Board | null; err: string | null } {
  const [board, setBoard] = useState<Board | null>(() => boardFromWire(initial));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const calls = await listCalls(getConn(), caller ? new PublicKey(caller) : undefined);
        const [sol, btc] = await Promise.all([0, 1].map((a) => readPrice(getConn(), a).catch(() => null)));
        if (!alive) return;
        setBoard({ calls, recs: buildRecords(calls), prices: { 0: sol, 1: btc } });
        setErr(null);
      } catch (e) { if (alive) setErr(friendlyError(e)); }
    };
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [caller]);
  return { board, err };
}
