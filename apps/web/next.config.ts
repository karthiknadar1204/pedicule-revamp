import { readWebConfig } from "@repo/config";
import type { NextConfig } from "next";

const { API_ORIGIN } = readWebConfig(process.env);

const config: NextConfig = {
  serverExternalPackages: ["playwright-core"],
  devIndicators: false,
  logging: {
    incomingRequests: {
      ignore: [
        /^\/api\/auth\//,
        /^\/api\/oauth\//,
        /^\/agents\/consent/,
        /^\/api\/integrations\/(google|slack)\/callback/,
        /^\/api\/v1\/github\/(callback|installed)/,
      ],
    },
  },
  async headers() {
    return [
      {
        source: "/agents/consent",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/content",
        has: [{ type: "query", key: "view", value: "search" }],
        destination: "/dashboard?view=search",
      },
      {
        source: "/content",
        has: [{ type: "query", key: "view", value: "keywords" }],
        destination: "/dashboard?view=keywords",
      },
      {
        source: "/content",
        has: [{ type: "query", key: "view", value: "opportunities" }],
        destination: "/dashboard?view=opportunities",
      },
      {
        source: "/content",
        has: [{ type: "query", key: "view", value: "queue" }],
        destination: "/dashboard?view=queue",
      },
      {
        source: "/content",
        destination: "/dashboard?view=content",
      },
      {
        source: "/settings/agents",
        destination: "/dashboard?view=agents",
      },
      {
        source: "/.well-known/oauth-authorization-server",
        destination: `${API_ORIGIN}/.well-known/oauth-authorization-server`,
      },
      {
        source: "/.well-known/oauth-protected-resource/:path*",
        destination: `${API_ORIGIN}/.well-known/oauth-protected-resource/:path*`,
      },
      { source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` },
    ];
  },
};

export default config;
