"use client";
import { useEffect, useState } from "react";
import { clusterOffsetSeconds } from "./chain";
import { getConn } from "./wallet";

/** Cluster-corrected "now" in seconds, ticking every second. */
export function useClusterNow(): number {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { clusterOffsetSeconds(getConn()).then(setOffset).catch(() => {}); }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now + offset;
}
