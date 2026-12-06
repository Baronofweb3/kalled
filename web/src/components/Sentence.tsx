// The call as a sentence with the colour rule applied: the word "above" and the target are green, "below" and its
// target are purple. Used on the Call Card and anywhere a call is written out in running UI.
import { dirColor } from "@/lib/tokens";
import { sentenceOf } from "@/lib/ui";
import type { CallData } from "@/lib/chain";

export default function Sentence({ call, now, withBy = false }: { call: CallData; now?: number; withBy?: boolean }) {
  const s = sentenceOf(call, now);
  const c = dirColor(call.above);
  return (
    <>
      {s.asset} <span className="dir" style={{ color: c }}>{s.dir}</span> <span className="tgt" style={{ color: c }}>{s.target}</span>
      {withBy && <> <span className="mute">by {s.by}</span></>}
    </>
  );
}
