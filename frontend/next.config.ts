import type { NextConfig } from "next";

// No full Content-Security-Policy: wallet modules, passkeys and the RPC and AXIS hosts would each need an exception, and
// Next's inline scripts a nonce that makes every page dynamic. No Cross-Origin-Opener-Policy: it cuts off wallet pop-ups.
const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
];

const config: NextConfig = {
  // The Docker image copies only the files the server needs. `next start` does not run from that layout.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  transpilePackages: ["@eros/stellar-clients"],
  turbopack: { root: __dirname, resolveAlias: { "@creit-tech/stellar-wallets-kit/modules/utils": "./src/lib/stellar/passkey/no-wallet-adapter.ts" } },
  outputFileTracingRoot: __dirname,
  reactStrictMode: true,
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: security }],
};

export default config;
