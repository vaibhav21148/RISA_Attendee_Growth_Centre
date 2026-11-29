import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the seed route reads the original dataset and schema from disk at runtime
  outputFileTracingIncludes: {
    "/api/admin/seed": ["./data/raw/**", "./db/**"],
    "/api/health": ["./data/raw/**", "./db/**"],
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
