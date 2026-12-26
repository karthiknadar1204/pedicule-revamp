#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { AuthorizationResponseError, ResponseBodyError } from "oauth4webapi";
import { accessToken, login, logout } from "./oauth";
import { CliError, origin, store } from "./session";

const supportedScopes = [
  "read",
  "prompts",
  "checks",
  "keywords",
  "research",
  "suggestions",
  "writer",
  "editorial",
];
const help = `Pedicule CLI
  pedicule login [--url http://localhost:3100] [--scopes ${supportedScopes.join(",")}] [--no-open]
  pedicule list
  pedicule get_project
  pedicule get_report --out report.json
  pedicule get_articles
  pedicule get_article --json '{"id":"article-uuid"}'
  pedicule get_reviews
  pedicule get_review --json '{"id":"article-uuid"}'
  pedicule review_article --json - < decision.json
  pedicule get_writer_tasks
  pedicule submit_writer_task --json - < answer.json
  pedicule submit_article --json - < article.json
  pedicule <operation> [--json '{"limit":10}'] [--out file]
  pedicule logout

Sign-in requests read-only access by default. Select a project in the browser.
Use --scopes writer at login for article access and delegated tasks.
Use --scopes editorial for revisions, verification, decisions and review preferences.
Use PEDICULE_TOKEN and PEDICULE_URL for an existing REST access token.
Use PEDICULE_CONFIG_DIR to choose a private session directory.`;

function args() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        url: { type: "string" },
        scopes: { type: "string" },
        "no-open": { type: "boolean" },
        json: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch {
    throw new CliError(help);
  }
}

function body(value: string) {
  try {
    const obj = JSON.parse(value);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) return value;
  } catch {
    throw new CliError("Provide a JSON object with --json.");
  }
  throw new CliError("Provide a JSON object with --json.");
}

async function run() {
  const {
    positionals: [command, ...extra],
    values,
  } = args();
  if (values.help || !command) return console.log(help);
  if (extra.length || !/^[a-z][a-z0-9_]*$/.test(command))
    throw new CliError(help);
  const url = values.url ?? Bun.env.PEDICULE_URL;
  const local = "http://localhost:3100";
  if (command === "login") {
    const scopes = new Set([
      "read",
      ...(values.scopes ?? "read").split(/[, ]+/),
    ]);
    if ([...scopes].some((s) => !supportedScopes.includes(s)))
      throw new CliError(
        "Supported scopes are " + supportedScopes.join(", ") + ".",
      );
    const result = await login(
      origin(url ?? local),
      [...scopes].join(" "),
      !values["no-open"],
    );
    return console.log(JSON.stringify(result));
  }
  if (values.scopes || values["no-open"]) throw new CliError(help);
  const supplied = Bun.env.PEDICULE_TOKEN;
  if (supplied && command === "logout")
    throw new CliError(
      "Unset PEDICULE_TOKEN and revoke access in Settings → Agents.",
    );
  const session = supplied ? null : store.read();
  const base = origin(session?.origin ?? Bun.env.PEDICULE_URL ?? local);
  if (url && origin(url) !== base)
    throw new CliError("The credential belongs to another origin.");
  if (command === "logout" && session) {
    await logout(session);
    return console.log(JSON.stringify({ connected: false }));
  }
  const input =
    command === "list"
      ? null
      : body(
          values.json === "-" ? await Bun.stdin.text() : (values.json ?? "{}"),
        );
  if (values.out && existsSync(values.out))
    throw new CliError("The export path already exists. Choose another file.");
  const token = session ? await accessToken(session) : supplied;
  const urlPath = "/api/v1/agent" + (input ? "/" + command : "");
  const response = await fetch(base + urlPath, {
    method: input ? "POST" : "GET",
    body: input,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    redirect: "error",
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as {
      code?: string;
    } | null;
    const code =
      err?.code && /^[A-Z_]{1,80}$/.test(err.code)
        ? err.code
        : "REQUEST_FAILED";
    const retry = response.headers.get("retry-after");
    const details = [
      `HTTP ${response.status} ${code}`,
      response.status === 401 && "Sign in again with pedicule login.",
      response.status === 429 && retry && `Retry after ${retry} seconds.`,
    ].filter(Boolean);
    throw new CliError(details.join("\n"));
  }
  const output = JSON.stringify(await response.json(), null, 2) + "\n";
  if (!values.out) return process.stdout.write(output);
  try {
    await writeFile(values.out, output, { flag: "wx", mode: 0o600 });
  } catch {
    throw new CliError(
      "Request completed but the export file could not be written.",
    );
  }
}

try {
  await run();
} catch (error) {
  const message =
    error instanceof CliError
      ? error.message
      : error instanceof AuthorizationResponseError
        ? "Authorization declined."
        : error instanceof ResponseBodyError
          ? "Authorization failed. Sign in again with pedicule login."
          : "Could not complete the request. Check the Pedicule URL and connection.";
  console.error(message);
  process.exitCode = 1;
}
