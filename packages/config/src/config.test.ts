import { expect, test } from "bun:test";
import {
  readApiConfig,
  readAuthConfig,
  readGoogleConfig,
  readWebConfig,
  readWorkerConfig,
} from "./index";

const db = {
  DATABASE_URL:
    "postgresql://pedicule_runtime:example@ep-test-pooler.region.neon.tech/db?sslmode=verify-full",
};

const worker = {
  REDIS_URL: "redis://127.0.0.1:6385",
  WORKER_DATABASE_URL:
    "postgresql://pedicule_worker:example@ep-test-pooler.region.neon.tech/db?sslmode=verify-full",
};

test("each process receives only its own settings", () => {
  const env = {
    ...db,
    ...worker,
    DATABASE_URL_UNPOOLED: "private",
    BUILD_REVISION: "a13b",
    API_PORT: "4100",
    CHECK_PLATFORM_ENABLED: "1",
    CHECK_PLATFORM_SUPPLIERS: "openai,anthropic,google,perplexity,dataforseo",
    CHECK_OPENAI_KEY: "ignored-legacy-openai",
    CHECK_ANTHROPIC_KEY: "ignored-legacy-anthropic",
    CHECK_GEMINI_KEY: "ignored-legacy-gemini",
    CHECK_PERPLEXITY_KEY: "ignored-legacy-perplexity",
    CHECK_DATAFORSEO_KEY: "ignored:legacy-dataforseo",
    OPENAI_API_KEY: "ignored-legacy-openai",
    TOKEN: "private",
  };
  expect(readWorkerConfig(env)).toEqual({
    DATABASE_URL: worker.WORKER_DATABASE_URL,
    REDIS_URL: worker.REDIS_URL,
    QUEUE_PREFIX: "pedicule",
    DISPATCH_INTERVAL_MS: 3000,
    DATABASE_POOL_MAX: 4,
    BUILD_REVISION: "a13b",
  });
  expect(readApiConfig(env)).toEqual({
    ...db,
    DATABASE_POOL_MAX: 4,
    BUILD_REVISION: "a13b",
    API_PORT: 4100,
  });
  expect(readWebConfig(env)).toEqual({ API_ORIGIN: "http://127.0.0.1:4000" });
  expect(readApiConfig({ ...db, BUILD_REVISION: "a13b" }).API_PORT).toBe(4000);
});

test("invalid settings report only the field names", () => {
  expect(() =>
    readWorkerConfig({
      ...db,
      REDIS_URL: worker.REDIS_URL,
      BUILD_REVISION: "ok",
    }),
  ).toThrow(/^Invalid configuration: WORKER_DATABASE_URL$/);
  expect(() => readWorkerConfig(worker)).toThrow(
    /^Invalid configuration: BUILD_REVISION$/,
  );
  expect(() =>
    readApiConfig({ ...db, API_PORT: "65536", BUILD_REVISION: "ok" }),
  ).toThrow(/^Invalid configuration: API_PORT$/);
  for (const API_ORIGIN of [
    "https://user:secret@example.org",
    "file:///private",
    "https://example.org/path",
    "invalid",
  ]) {
    expect(() => readWebConfig({ API_ORIGIN })).toThrow(
      /^Invalid configuration: API_ORIGIN$/,
    );
  }
});

test("auth requires a secure public origin and private credentials", () => {
  const config = {
    BETTER_AUTH_URL: "http://localhost:3100",
    BETTER_AUTH_SECRET: crypto.randomUUID(),
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "private",
  };
  expect(readAuthConfig(config)).toEqual(config);
  expect(readWebConfig(config)).toEqual({
    API_ORIGIN: "http://127.0.0.1:4000",
  });
  expect(
    readAuthConfig({ ...config, BETTER_AUTH_URL: "https://app.example.org/" })
      .BETTER_AUTH_URL,
  ).toBe("https://app.example.org");
  for (const BETTER_AUTH_URL of [
    "http://example.org",
    "https://app.example.org/callback",
    "https://app.example.org/?private",
  ]) {
    expect(() => readAuthConfig({ ...config, BETTER_AUTH_URL })).toThrow(
      /^Invalid configuration: BETTER_AUTH_URL$/,
    );
  }
  expect(() =>
    readAuthConfig({
      ...config,
      BETTER_AUTH_SECRET: "private",
      GOOGLE_CLIENT_SECRET: "",
    }),
  ).toThrow(
    /^Invalid configuration: BETTER_AUTH_SECRET, GOOGLE_CLIENT_SECRET$/,
  );
});

test("only loopback Redis accepts plaintext and Redis settings stay in the worker", () => {
  const config = {
    ...worker,
    BUILD_REVISION: "test",
    REDIS_URL: "rediss://default:private@queue.example.org:6380/1",
  };
  expect(readWorkerConfig(config).REDIS_URL).toBe(config.REDIS_URL);
  for (const REDIS_URL of [
    "redis://default:secret@queue.example.org:6379",
    "http://localhost:6379",
    "redis://localhost?tls=false",
    "redis://",
  ]) {
    expect(() => readWorkerConfig({ ...config, REDIS_URL })).toThrow(
      /^Invalid configuration: REDIS_URL$/,
    );
  }
  expect(() =>
    readWorkerConfig({ ...config, QUEUE_PREFIX: "bad:name" }),
  ).toThrow("QUEUE_PREFIX");
  expect(() =>
    readWorkerConfig({ ...config, DISPATCH_INTERVAL_MS: "0" }),
  ).toThrow("DISPATCH_INTERVAL_MS");
});

test("provider encryption is configured only for the API and rejects malformed keys", () => {
  const env = {
    ...db,
    ...worker,
    BUILD_REVISION: "a13b",
    PROVIDER_VAULT_KEY: Buffer.alloc(32, 75).toString("base64"),
  };
  expect(readApiConfig(env).PROVIDER_VAULT_KEY).toBe(env.PROVIDER_VAULT_KEY);
  expect(readWebConfig(env)).not.toHaveProperty("PROVIDER_VAULT_KEY");
  expect(readWorkerConfig(env)).not.toHaveProperty("PROVIDER_VAULT_KEY");
  expect(() => readApiConfig({ ...env, PROVIDER_VAULT_KEY: "secret" })).toThrow(
    /^Invalid configuration: PROVIDER_VAULT_KEY$/,
  );
});

test("reporting is optional and uses an OAuth project separate from sign-in", () => {
  const login = { GOOGLE_CLIENT_ID: "123-login" };
  expect(readGoogleConfig(login)).toBeNull();
  const credentials = {
    GOOGLE_REPORTING_CLIENT_ID: "456-reporting",
    GOOGLE_REPORTING_CLIENT_SECRET: "only-for-reporting",
  };
  expect(readGoogleConfig({ ...login, ...credentials })?.clientId).toBe(
    "456-reporting",
  );
  expect(() =>
    readGoogleConfig({ ...credentials, GOOGLE_CLIENT_ID: "456-other" }),
  ).toThrow("separate project");
  expect(() =>
    readGoogleConfig({ GOOGLE_REPORTING_CLIENT_ID: "456-reporting" }),
  ).toThrow("GOOGLE_REPORTING_CLIENT_SECRET");
});
