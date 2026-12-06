import { loadBoard } from "@/lib/server-data";
import LeaderboardView from "./LeaderboardView";

export const revalidate = 30;

export default async function Leaderboard() {
  return <LeaderboardView initial={await loadBoard()} />;
}
