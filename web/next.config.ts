import type { NextConfig } from "next";
const config: NextConfig = {
  reactStrictMode: true,
  // the generated share images read the brand mark from disk
  outputFileTracingIncludes: { "/api/icon": ["./public/brand/kalled-mark.svg"], "/c/[call]/opengraph-image": ["./public/brand/kalled-mark.svg"], "/c/[call]/twitter-image": ["./public/brand/kalled-mark.svg"] },
  // The record page moved from /caller/<address> to /u/<address>; keep old links working.
  async redirects() { return [{ source: "/caller/:address", destination: "/u/:address", permanent: true }]; },
};
export default config;
