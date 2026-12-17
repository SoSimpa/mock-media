import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Caching stays off: every page is per-user and dynamic, and caching would hide the live SQL traces the app is meant to teach.
  cacheComponents: false,
  partialPrefetching: false,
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
