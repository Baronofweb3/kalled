import type { Metadata } from "next";
import "./globals.css";
import { WalletProvider } from "@/lib/wallet";
import Header from "@/components/Header";

export const metadata: Metadata = {
  title: "KALLED: calls with skin in the game",
  description: "Call a crypto price with a SOL bond. Anyone can bet with or against you. Settled by Pyth on Solana.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>
          <Header />
          <main>{children}</main>
          <footer>Devnet only. Play money. Prices come straight from Pyth on Solana.</footer>
        </WalletProvider>
      </body>
    </html>
  );
}
