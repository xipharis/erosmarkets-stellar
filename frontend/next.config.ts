import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@eros/stellar-clients"],
  turbopack: { root: __dirname },
  outputFileTracingRoot: __dirname,
  reactStrictMode: true,
};

export default config;
