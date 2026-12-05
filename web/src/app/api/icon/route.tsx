import { ImageResponse } from "next/og";
import { loadForImage, renderCard } from "@/lib/og";

export const dynamic = "force-dynamic";
// 600x600 PNG used as the Blink card image: the same Call Card look as the site. ?call=<address> for a call; otherwise the brand card.
export async function GET(req: Request) {
  const call = new URL(req.url).searchParams.get("call");
  const data = await loadForImage(call);
  return new ImageResponse(await renderCard(data, 600, 600), {
    width: 600, height: 600,
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300" },
  });
}
