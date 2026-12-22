import { database, migration } from "./database";
import { z } from "zod";

type Environment = Record<string, string | undefined>;

const runtime = database.extend({
  BUILD_REVISION: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
});

const api = runtime.extend({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
});

const web = z.object({
  API_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value))
    .refine(
      (url) =>
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === "/",
    )
    .transform((url) => url.origin)
    .default("http://127.0.0.1:4000"),
});

function read<T>(schema: z.ZodType<T>, env: Environment): T {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const keys = result.error.issues.map((issue) => issue.path.join("."));
  throw new Error(`Invalid configuration: ${keys.join(", ")}`);
}

export const readApiConfig = (env: Environment) => read(api, env);
export const readWorkerConfig = (env: Environment) => read(runtime, env);
export const readWebConfig = (env: Environment) => read(web, env);
export type { DatabaseConfig } from "./database";
export const readDatabaseConfig = (env: Environment) => read(database, env);
export const readMigrationConfig = (env: Environment) => read(migration, env);
