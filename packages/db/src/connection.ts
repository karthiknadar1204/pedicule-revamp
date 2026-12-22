import { SQL } from "bun";
import { Pool } from "pg";

export type Endpoint = { hostname: string; port: number };

export function connect(url: string, max: number) {
  const target = new URL(url);
  return new SQL(url, {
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

export function connectRuntime(url: string, max: number, endpoint?: Endpoint) {
  const target = new URL(url);
  const rejectUnauthorized =
    target.searchParams.get("sslmode") === "verify-full";
  target.search = "";
  if (endpoint) {
    target.hostname = endpoint.hostname;
    target.port = String(endpoint.port);
  }
  const pool = new Pool({
    connectionString: target.href,
    max,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 20000,
    maxLifetimeSeconds: 300,
    ssl: { rejectUnauthorized },
  });
  pool.on("error", () => {
    console.warn(JSON.stringify({ event: "idle_database_disconnect" }));
  });
  return pool;
}
