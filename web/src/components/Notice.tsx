export type Note = { kind: "err" | "ok" | "info"; text: string; link?: string; at?: number } | null;
export default function Notice({ note }: { note: Note }) {
  if (!note) return null;
  return (
    <div className={`msg ${note.kind}`} role={note.kind === "err" ? "alert" : "status"}>
      {note.text}{" "}
      {note.link && <a href={note.link} target="_blank" rel="noreferrer">View transaction</a>}
    </div>
  );
}
export const txLink = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
