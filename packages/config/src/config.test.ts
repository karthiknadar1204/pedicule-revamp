import { expect, test } from "bun:test";
import { readApiConfig, readWebConfig, readWorkerConfig } from "./index";

test("each process receives only its own settings", () => {
  const env = { BUILD_REVISION: "a13b", API_PORT: "4100", TOKEN: "private" };
  expect(readWorkerConfig(env)).toEqual({ BUILD_REVISION: "a13b" });
  expect(readApiConfig(env)).toEqual({
    BUILD_REVISION: "a13b",
    API_PORT: 4100,
  });
  expect(readWebConfig(env)).toEqual({ API_ORIGIN: "http://127.0.0.1:4000" });
  expect(readApiConfig({ BUILD_REVISION: "a13b" }).API_PORT).toBe(4000);
});

test("invalid settings report only the field names", () => {
  expect(() => readWorkerConfig({})).toThrow(
    /^Invalid configuration: BUILD_REVISION$/,
  );
  expect(() =>
    readApiConfig({ API_PORT: "65536", BUILD_REVISION: "ok" }),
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
