import { database, migration, workerDatabase } from "./database";
import { z } from "zod";

type Environment = Record<string, string | undefined>;

const revision = z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/);
const worker = workerDatabase.and(z.object({ BUILD_REVISION: revision }));

const api = database.extend({
  BUILD_REVISION: revision,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
});

const origin = z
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
  .transform((url) => url.origin);

const web = z.object({
  API_ORIGIN: origin.default("http://127.0.0.1:4000"),
});

const auth = z.object({
  BETTER_AUTH_URL: origin.refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
  }),
  BETTER_AUTH_SECRET: z.string().trim().min(32),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
});

function read<T>(schema: z.ZodType<T>, env: Environment): T {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const keys = result.error.issues.map((issue) => issue.path.join("."));
  throw new Error(`Invalid configuration: ${keys.join(", ")}`);
}

export const readAuthConfig = (env: Environment) => read(auth, env);
export const readApiConfig = (env: Environment) => read(api, env);
export const readWorkerConfig = (env: Environment) => read(worker, env);
export const readWebConfig = (env: Environment) => read(web, env);
export type { DatabaseConfig } from "./database";
export const readDatabaseConfig = (env: Environment) => read(database, env);
export const readWorkerDatabaseConfig = (env: Environment) =>
  read(workerDatabase, env);
export const readMigrationConfig = (env: Environment) => read(migration, env);
