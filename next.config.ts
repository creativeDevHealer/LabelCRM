import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  images: {
    // 75 is Next's default and the only quality allowed unless listed. 90 is
    // for the landing bento cards — UI screenshots with small type, where 75
    // visibly smears (Dev Corrections (10) §7).
    qualities: [75, 90],
  },
  // Contact file uploads use Server Actions + FormData; default limit is 1MB.
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
  async headers() {
    return [
      {
        // The trial payment dialog hands the app font to Stripe's Payment
        // Element, which renders in an iframe on js.stripe.com — a cross-
        // origin font load, so it needs CORS. Fonts only; nothing else here.
        source: "/fonts/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
  async rewrites() {
    return [
      {
        // Apple fetches this exact path to verify domain ownership before
        // allowing Apple Pay. Served from a route handler so the contents come
        // from an env var rather than a committed file.
        source: "/.well-known/apple-developer-merchantid-domain-association",
        destination: "/api/apple-pay-domain-association",
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  silent: !process.env.CI,
  disableLogger: true,
  widenClientFileUpload: true,
  tunnelRoute: "/monitoring",
});
