import { readWebConfig } from "@repo/config";
import type { NextConfig } from "next";

const { API_ORIGIN } = readWebConfig(process.env);

const config: NextConfig = {
  devIndicators: false,
  logging: { incomingRequests: { ignore: [/^\/api\/auth\//] } },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
};

export default config;
