import { SQL } from "bun";

export type Endpoint = { hostname: string; port: number };

export function connect(url: string, max: number, endpoint?: Endpoint) {
  const target = new URL(url);
  return new SQL(url, {
    ...endpoint,
    max,
    connectionTimeout: 5,
    idleTimeout: 20,
    maxLifetime: 300,
    prepare: false,
    tls: {
      serverName: target.hostname,
      rejectUnauthorized: target.searchParams.get("sslmode") === "verify-full",
    },
  });
}
