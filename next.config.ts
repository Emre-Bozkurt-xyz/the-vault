import type { NextConfig } from "next";

import { ASSET_LIMITS } from "./lib/config/asset-limits";
import { buildEnforcedCsp } from "./lib/security/csp";

const nextConfig: NextConfig = {
  output: "standalone",
  // `GET /api/embed/documents/:id/rendered` renders `MarkdownDocument` to a
  // static HTML string via `renderToStaticMarkup` for Den's read view (docs/
  // DEN_EMBED_BRIDGE.md §B.4). Turbopack's default RSC bundling resolves
  // `react-dom/server` through the `react-server` export condition inside
  // Route Handlers, which strips the legacy sync renderer entirely. Marking
  // `react-dom` external keeps that one Node-runtime route handler on a plain
  // `require()` of the real package instead.
  serverExternalPackages: ["react-dom"],
  experimental: {
    // `proxy.ts` runs on `/api/assets`, so Next buffers upload bodies for it and
    // silently truncates them past this size (default 10 MB). Only the
    // single-request upload path sends file bytes here; larger files go
    // straight to R2. The extra MiB covers multipart form framing.
    proxyClientMaxBodySize: ASSET_LIMITS.proxyBodyCeilingBytes + 1024 * 1024,
  },
  // The enforced CSP for every route except `/embed/...`. It lives here, not in
  // `proxy.ts`, because Next copies every header the proxy puts on a response
  // onto the request as well, and the renderer takes its script nonce from the
  // request's `Content-Security-Policy` before its report-only one. This
  // policy has no nonce, so set from the proxy it hid the report-only policy's
  // nonce and Next never nonced its own scripts. Headers set here reach only
  // the response. It is static, so baking it at build time loses nothing;
  // `/embed/...` keeps its runtime-configured policy in the proxy, and
  // `/visual-frame/...` sends its own.
  async headers() {
    return [
      {
        source: "/((?!embed/|visual-frame/).*)",
        headers: [{ key: "Content-Security-Policy", value: buildEnforcedCsp() }],
      },
      // Isolated visuals have an opaque origin, so these public files are
      // cross-origin to them: fonts, and the libraries extensions run there.
      {
        source: "/_next/static/media/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      {
        // Versioned paths (`scripts/copy-extension-vendor.mjs`).
        source: "/vendor/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default nextConfig;
