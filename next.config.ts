import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Profiles are read from disk at request time; ship the committed aggregates with the server.
  outputFileTracingIncludes: {
    "/": ["./src/data/aggregates/**/*"],
    "/api/**/*": ["./src/data/aggregates/**/*"],
  },
};

export default nextConfig;
