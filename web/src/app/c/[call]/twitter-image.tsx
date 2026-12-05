import { ImageResponse } from "next/og";
import { loadForImage, renderCard } from "@/lib/og";

export const alt = "A KALLED call: the call, the caller's record, the pool split and the verdict";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const revalidate = 60;

export default async function Image({ params }: { params: Promise<{ call: string }> }) {
  const { call } = await params;
  return new ImageResponse(await renderCard(await loadForImage(call), size.width, size.height), { ...size });
}
