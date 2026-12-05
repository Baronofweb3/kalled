import { ImageResponse } from "next/og";

// 600x600 PNG used as the Blink card image. Text comes from the query, trimmed and length-limited.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const title = (u.searchParams.get("t") ?? "KALLED").slice(0, 40);
  const sub = (u.searchParams.get("s") ?? "").slice(0, 20);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", background: "#0f1115", color: "#e8eaf0", fontFamily: "sans-serif" }}>
        <div style={{ fontSize: 40, letterSpacing: 8, color: "#9b87f5", marginBottom: 40 }}>KALLED</div>
        <div style={{ fontSize: 64, fontWeight: 700, textAlign: "center", padding: "0 40px" }}>{title}</div>
        {sub ? <div style={{ fontSize: 36, color: "#8a92a3", marginTop: 24 }}>{`target ${sub}`}</div> : null}
        <div style={{ fontSize: 30, color: "#f5b84a", marginTop: 48 }}>bet with or against · devnet</div>
      </div>
    ),
    { width: 600, height: 600, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } },
  );
}
