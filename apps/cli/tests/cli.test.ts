import { test, expect } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentials } from "../src/session";

const cli = join(import.meta.dir, "../src/index.ts");

function run(directory: string, ...args: string[]) {
  const process = Bun.spawnSync([Bun.which("bun")!, cli, ...args], {
    env: { PEDICULE_CONFIG_DIR: directory },
    cwd: directory,
  });
  return {
    status: process.exitCode,
    out: process.stdout.toString(),
    error: process.stderr.toString(),
  };
}

test("CLI rejects bad input and cross-origin access before sending credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "pedicule-test-"));
  try {
    expect(run(directory, "list").error).toContain("pedicule login");
    expect(
      run(directory, "login", "--url", "http://example.org").error,
    ).toContain("HTTPS");
    expect(run(directory, "login", "--scopes", "admin").error).toContain(
      "Supported scopes",
    );
    const session = {
      origin: "http://localhost:3100",
      clientId: crypto.randomUUID(),
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
      expires: Date.now() + 3600_000,
    };
    credentials(directory).save(session);
    const result = run(directory, "get_report", "--url", "https://example.org");
    expect(result.status).toBe(1);
    expect(result.out).toBe("");
    expect(result.error).toContain("another origin");
    expect(result.error).not.toContain(session.access);
    expect(result.error).not.toContain(session.refresh);
    expect(run(directory, "get_project", "--json", "[]").error).toContain(
      "JSON object",
    );
    expect(run(directory, "list", "--out", "session.json").error).toContain(
      "already exists",
    );
    expect(credentials(directory).read()).toEqual(session);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("session rotation uses private files and refuses insecure paths", () => {
  const directory = mkdtempSync(join(tmpdir(), "pedicule-test-"));
  try {
    const folder = join(directory, "config");
    const path = join(folder, "session.json");
    const store = credentials(folder);
    const session = {
      origin: "https://app.example.com",
      clientId: crypto.randomUUID(),
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
      expires: Date.now() + 3600_000,
    };
    store.save(session);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const rotated = {
      ...session,
      access: crypto.randomUUID(),
      refresh: crypto.randomUUID(),
    };
    store.save(rotated);
    expect(store.read()).toEqual(rotated);
    expect(readdirSync(folder)).toEqual(["session.json"]);
    chmodSync(path, 0o644);
    expect(store.read).toThrow("private Pedicule session");
    store.remove();
    expect(readdirSync(folder)).toEqual([]);
    symlinkSync(cli, path);
    expect(store.read).toThrow("private Pedicule session");
    chmodSync(folder, 0o755);
    expect(() => store.save(session)).toThrow("private Pedicule configuration");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
