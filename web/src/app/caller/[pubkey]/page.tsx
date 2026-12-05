"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { callTitle, fmtSol, fmtTime, friendlyError, listCalls, outcomeOf, short, type CallData } from "@/lib/chain";
import { getConn } from "@/lib/wallet";

// Counted from the call accounts themselves, so it is correct for every call ever made, whichever
// program version settled it. Only CONTESTED calls (someone bet against) count as a win or a loss.
export default function CallerPage() {
  const { pubkey } = useParams<{ pubkey: string }>();
  const pk = useMemo(() => { try { return new PublicKey(pubkey); } catch { return null; } }, [pubkey]);
  const [calls, setCalls] = useState<CallData[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!pk) return;
    listCalls(getConn(), pk).then(setCalls).catch((e) => setErr(friendlyError(e)));
  }, [pk]);

  if (!pk) return <h1>Not a valid wallet address</h1>;
  const stat = (o: string) => (calls ?? []).filter((c) => outcomeOf(c) === o).length;
  const wins = stat("right"), losses = stat("wrong");
  const bondLost = (calls ?? []).filter((c) => outcomeOf(c) === "wrong").reduce((s, c) => s + c.bond, 0n);
  const contested = wins + losses;
  const label: Record<string, string> = { open: "open", right: "right", wrong: "wrong", unchallenged: "unchallenged (refunded)", voided: "voided (refunded)" };

  return (
    <>
      <h1>Record for {short(pk)}</h1>
      <p className="sub">Only calls that someone bet against count. Calls nobody challenged are refunded and left out.</p>
      {err && <div className="msg err">{err}</div>}
      {!calls && !err && <p className="mute">Loading…</p>}
      {calls && (
        <>
          <div className="card stats">
            <div className="stat"><div className="n good">{wins}</div><div className="l">Wins</div></div>
            <div className="stat"><div className="n bad">{losses}</div><div className="l">Losses</div></div>
            <div className="stat"><div className="n">{fmtSol(bondLost)}</div><div className="l">SOL of bond lost</div></div>
            <div className="stat"><div className="n">{contested ? Math.round((wins / contested) * 100) + "%" : "–"}</div><div className="l">Win rate (contested)</div></div>
          </div>
          <p className="small mute">{calls.length} calls made · {stat("open")} open · {stat("unchallenged") + stat("voided")} refunded without counting.</p>
          <h2>Calls</h2>
          {calls.length === 0 ? <p className="mute">No calls yet.</p> : (
            <table>
              <thead><tr><th>Call</th><th>Deadline</th><th>Against pool</th><th>Result</th></tr></thead>
              <tbody>{calls.map((c) => (
                <tr key={c.address.toBase58()}>
                  <td><Link href={`/c/${c.address.toBase58()}`}>{callTitle(c)}</Link></td>
                  <td>{fmtTime(c.deadline)}</td><td>{fmtSol(c.againstTotal)} SOL</td><td>{label[outcomeOf(c)]}</td>
                </tr>))}</tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
