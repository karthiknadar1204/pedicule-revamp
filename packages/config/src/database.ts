import { z } from "zod";

function connectionString(pooled: boolean) {
  return z.string().refine((value) => {
    const url = URL.parse(value);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol))
      return false;
    if (!url.password || !url.username || url.pathname.length < 2 || url.hash)
      return false;
    if ((url.username === "pedicule_runtime") !== pooled) return false;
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
  DATABASE_URL: connectionString(true),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(10).default(4),
});

export const migration = z.object({
  DATABASE_URL_UNPOOLED: connectionString(false),
});

export type DatabaseConfig = z.output<typeof database>;
