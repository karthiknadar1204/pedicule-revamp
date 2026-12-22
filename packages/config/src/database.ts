import { z } from "zod";

const runtimeRoles = ["pedicule_runtime", "pedicule_worker"] as const;
const poolSize = z.coerce.number().int().min(1).max(10).default(4);

function connectionString(role: (typeof runtimeRoles)[number] | "owner") {
  const pooled = role !== "owner";
  return z.string().refine((value) => {
    const url = URL.parse(value);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol))
      return false;
    if (!url.password || !url.username || url.pathname.length < 2 || url.hash)
      return false;
    if (pooled && url.username !== role) return false;
    if (!pooled && runtimeRoles.some((name) => url.username === name))
      return false;
    const mode = url.searchParams.get("sslmode");
    if ([...url.searchParams.keys()].some((key) => key !== "sslmode"))
      return false;
    if (url.searchParams.size !== 1) return false;
    if (["localhost", "127.0.0.1"].includes(url.hostname)) {
      return mode === "require" || mode === "verify-full";
    }
    return (
      url.hostname.endsWith(".neon.tech") &&
      url.hostname.includes("-pooler.") === pooled &&
      mode === "verify-full"
    );
  });
}

export const database = z.object({
  DATABASE_URL: connectionString("pedicule_runtime"),
  DATABASE_POOL_MAX: poolSize,
});

export const workerDatabase = z
  .object({
    WORKER_DATABASE_URL: connectionString("pedicule_worker"),
    DATABASE_POOL_MAX: poolSize,
  })
  .transform(({ WORKER_DATABASE_URL, DATABASE_POOL_MAX }) => ({
    DATABASE_URL: WORKER_DATABASE_URL,
    DATABASE_POOL_MAX,
  }));

export const migration = z.object({
  DATABASE_URL_UNPOOLED: connectionString("owner"),
});

export type DatabaseConfig = z.output<typeof database>;
