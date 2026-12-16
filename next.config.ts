import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Caching stays off: app/api routes need runtime = "nodejs" for better-sqlite3, every page is per-user, and caching would hide the live SQL traces.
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
