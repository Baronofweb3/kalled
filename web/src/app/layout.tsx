import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/lib/wallet";
import Header from "@/components/Header";
import { tokensCss } from "@/lib/tokens";

const head = Space_Grotesk({ subsets: ["latin"], variable: "--font-head", display: "swap", weight: ["500", "600", "700"] });
const body = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap", weight: ["500", "600", "700"] });

export const metadata: Metadata = {
  title: { default: "KALLED: call it, back it, get kalled out", template: "%s | KALLED" },
  description: "A public on-chain record of who calls markets right, with money on it. Lock a SOL bond behind a price call; anyone can bet with or against you. Settled by Pyth on Solana.",
  icons: {
    icon: [{ url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  metadataBase: process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL) : undefined,
};
export const viewport: Viewport = { themeColor: "#08080D", width: "device-width", initialScale: 1 };

const GITHUB = process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/Baronofweb3/kalled";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${head.variable} ${body.variable} ${mono.variable}`}>
      <head><style dangerouslySetInnerHTML={{ __html: tokensCss() }} /></head>
      <body>
        <a href="#main" className="skip">Skip to content</a>
        <WalletProvider>
          <Header />
          {children}
          <footer className="foot">
            Devnet. Play money. Prices from Pyth on Solana. · <a href={GITHUB} target="_blank" rel="noreferrer">GitHub</a>
          </footer>
        </WalletProvider>
      </body>
    </html>
  );
}
