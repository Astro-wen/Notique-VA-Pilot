import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The commit this build came from, so an open tab can tell when a newer version is live.
  env: { NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA ?? "dev" },
  // How it works is the top of Help now. Old links still arrive.
  redirects: async () => [
    { source: "/how", destination: "/help", permanent: false },
    { source: "/va", has: [{ type: "query", key: "view", value: "how" }], destination: "/help", permanent: false },
  ],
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
