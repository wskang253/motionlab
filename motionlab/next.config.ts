import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
// One build identity (VCK §14-1): package.json version + Vercel deployment id (or build time locally).
// Inlined into the client and served by /version so open tabs can tell that a newer deploy exists.
const VERSION = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {version:string}).version;
const BUILD_ID = `${VERSION}+${(process.env.MOTIONLAB_BUILD_STAMP || process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString(36)).replace(/[^\w.-]/g, "").slice(0, 40)}`;
// Security headers (S4). CSP is limited to directives that do not depend on the API origin: the inference tunnel
// URL changes per start (direct upload, signed <video>, wss), so connect-src/media-src are intentionally not set.
const securityHeaders = [
  {key:"Content-Security-Policy", value:"frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"},
  {key:"X-Frame-Options", value:"DENY"},
  {key:"X-Content-Type-Options", value:"nosniff"},
  {key:"Referrer-Policy", value:"same-origin"},
  {key:"Permissions-Policy", value:"camera=(), microphone=(), geolocation=(), payment=(), usb=()"},
  {key:"Cross-Origin-Opener-Policy", value:"same-origin"},
];
// 완전 오프라인판 (scripts/build_offline.py sets MOTIONLAB_OFFLINE_BUILD=1): static export served by backend app/offline.py,
// which also sends the security headers. Only .tsx files are routes there, so the .ts route handlers (api proxy,
// /version) are left out; the offline server answers /api and /version itself.
const APP_PREVIEW = process.env.MOTIONLAB_APP_PREVIEW_BUILD === "1";
const OFFLINE = process.env.MOTIONLAB_OFFLINE_BUILD === "1" || APP_PREVIEW;
const config: NextConfig = OFFLINE ? {
  poweredByHeader: false,
  output: "export",
  distDir: APP_PREVIEW ? ".next-app-preview" : ".next-offline",
  // The preview is a standalone exported document; only its static chunks use this prefix.
  ...(APP_PREVIEW ? { assetPrefix: "/app-preview" } : {}),
  pageExtensions: ["tsx"],
  images: { unoptimized: true },
  // Same id as offline-build.txt (served at /version): the CUDA build adds "-cuda" (MOTIONLAB_OFFLINE_CUDA=1). Before
  // 2026-12-07 the CUDA page lacked it, so its update notice compared "-offline" with "-offline-cuda" and kept appearing.
  env: { NEXT_PUBLIC_BUILD_ID: `${BUILD_ID}-offline${process.env.MOTIONLAB_OFFLINE_CUDA === "1" ? "-cuda" : ""}`,
         NEXT_PUBLIC_OFFLINE: "1", NEXT_PUBLIC_APP_PREVIEW: APP_PREVIEW ? "1" : "0" },
} : {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  async headers() {
    return [{source:"/:path*", headers:securityHeaders},
      {source:"/app-preview/:path*",headers:[
        {key:"Content-Security-Policy",value:"frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'"},
        {key:"X-Frame-Options",value:"SAMEORIGIN"},
        {key:"Cache-Control",value:"no-cache"},
      ]}];
  },
};
export default config;
