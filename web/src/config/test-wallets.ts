// Wallets that only ever run the automated tests (end-to-end flows against devnet). They are real on-chain accounts and
// their calls are real, but they are excluded from the leaderboard so test traffic never ranks. Their record pages still work.
// Public addresses only; no keys. Add a line here to exclude another test wallet.
export const TEST_WALLETS: { address: string; label: string }[] = [
  { address: "9bYk9PBbVqKzyBGAmR78NGVndvggqJCAnCSLWD9QuqZF", label: "deploy wallet, used by the automated tests" },
  { address: "GibqXVkFnNf3oZWc9aSx6ribnMQY9Nxi5YKvq7WF78xE", label: "demo bettor, used by the automated tests" },
];
export const TEST_WALLET_SET: ReadonlySet<string> = new Set(TEST_WALLETS.map((w) => w.address));
