import { expect, test } from "bun:test";
import {
  readApiConfig,
  readAuthConfig,
  readWebConfig,
  readWorkerConfig,
} from "./index";

const db = {
  DATABASE_URL:
    "postgresql://pedicule_runtime:example@ep-test-pooler.region.neon.tech/db?sslmode=verify-full",
};

const worker = {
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
    TOKEN: "private",
  };
  expect(readWorkerConfig(env)).toEqual({
    DATABASE_URL: worker.WORKER_DATABASE_URL,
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
  expect(() => readWorkerConfig({ ...db, BUILD_REVISION: "ok" })).toThrow(
    /^Invalid configuration: WORKER_DATABASE_URL$/,
  );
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
