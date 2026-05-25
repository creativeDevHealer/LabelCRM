import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Contact file uploads use Server Actions + FormData; default limit is 1MB.
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
};

export default nextConfig;
