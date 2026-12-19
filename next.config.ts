import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // The app runs on a Next.js server (Firebase App Hosting): sign-in, data access and files go through its API.
  // There is no static export; a static copy would have no server to check who is asking.
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // A request passing src/proxy.ts is cut at 10 MB by default; a 20 MB file is about 27 MB as sent (lib/upload-limit.ts)
    proxyClientMaxBodySize: "28mb",
  },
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
