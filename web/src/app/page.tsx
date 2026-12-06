import { loadBoard } from "@/lib/server-data";
import HomeView from "./HomeView";

// Rendered on the server and cached for 30 s, so the first paint already has the calls in it.
export const revalidate = 30;

export default async function Home() {
  return <HomeView initial={await loadBoard()} />;
}
