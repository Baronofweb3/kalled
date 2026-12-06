import { loadBoard } from "@/lib/server-data";
import RecordView from "./RecordView";

export const revalidate = 30;

export default async function Record({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <RecordView address={address} initial={await loadBoard(address)} />;
}
