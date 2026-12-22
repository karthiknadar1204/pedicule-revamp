import { expect, test } from "bun:test";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "./index";

const runtime =
  "postgresql://pedicule_runtime:example@ep-test-pooler.region.neon.tech/db?sslmode=verify-full";
const worker = runtime.replace("pedicule_runtime", "pedicule_worker");
const owner =
  "postgresql://owner:example@ep-test.region.neon.tech/db?sslmode=verify-full";
const env = {
  DATABASE_URL: runtime,
  WORKER_DATABASE_URL: worker,
  DATABASE_URL_UNPOOLED: owner,
};

test("applications and migrations use separate credentials and bounded pools", () => {
  expect(readDatabaseConfig(env)).toEqual({
    DATABASE_URL: runtime,
    DATABASE_POOL_MAX: 4,
  });
  expect(readWorkerDatabaseConfig({ ...env, DATABASE_POOL_MAX: "2" })).toEqual({
    DATABASE_URL: worker,
    DATABASE_POOL_MAX: 2,
  });
  expect(readMigrationConfig(env)).toEqual({ DATABASE_URL_UNPOOLED: owner });
  for (const DATABASE_POOL_MAX of ["0", "1.5", "11"]) {
    expect(() => readDatabaseConfig({ ...env, DATABASE_POOL_MAX })).toThrow(
      /^Invalid configuration: DATABASE_POOL_MAX$/,
    );
  }
});

test("database errors only name the rejected field", () => {
  for (const WORKER_DATABASE_URL of [
    runtime,
    owner,
    worker.replace("-pooler", ""),
    worker.replace("verify-full", "disable"),
  ]) {
    expect(() => readWorkerDatabaseConfig({ WORKER_DATABASE_URL })).toThrow(
      /^Invalid configuration: WORKER_DATABASE_URL$/,
    );
  }
  for (const DATABASE_URL of [
    worker,
    owner,
    runtime.replace("-pooler", ""),
    runtime.replace("pedicule_runtime", "owner"),
    runtime.replace("verify-full", "disable"),
    runtime + "&sslmode=disable",
    "postgresql://invalid",
  ]) {
    expect(() => readDatabaseConfig({ DATABASE_URL })).toThrow(
      /^Invalid configuration: DATABASE_URL$/,
    );
  }
  for (const DATABASE_URL_UNPOOLED of [
    runtime,
    worker.replace("-pooler", ""),
    owner.replace("ep-test", "ep-test-pooler"),
  ]) {
    expect(() => readMigrationConfig({ DATABASE_URL_UNPOOLED })).toThrow(
      /^Invalid configuration: DATABASE_URL_UNPOOLED$/,
    );
  }
});
