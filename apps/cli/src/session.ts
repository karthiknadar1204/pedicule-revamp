import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export class CliError extends Error {}

export type Session = {
  origin: string;
  clientId: string;
  access: string;
  refresh: string;
  expires: number;
};

export function origin(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new CliError("Use an HTTPS origin or an HTTP loopback address.");
  return url.origin;
}

export function credentials(directory: string) {
  const file = join(directory, "session.json");

  function checkDirectory() {
    const dir = lstatSync(directory, { throwIfNoEntry: false });
    if (
      dir &&
      (!dir.isDirectory() || dir.mode & 0o077 || dir.uid !== process.getuid?.())
    )
      throw new CliError(
        "Use a private Pedicule configuration directory (mode 700).",
      );
  }
  function read(): Session {
    checkDirectory();
    const stats = lstatSync(file, { throwIfNoEntry: false });
    if (!stats) throw new CliError("Sign in with pedicule login first.");
    if (
      !stats.isFile() ||
      stats.mode & 0o077 ||
      stats.uid !== process.getuid?.()
    )
      throw new CliError("Use a private Pedicule session file (mode 600).");
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (
      !data ||
      typeof data.origin !== "string" ||
      origin(data.origin) !== data.origin ||
      !Number.isFinite(data.expires) ||
      ![data.access, data.refresh, data.clientId].every(
        (v) => typeof v === "string" && v,
      )
    )
      throw new CliError("Invalid session. Run pedicule login again.");
    return data;
  }
  function save(session: Session) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkDirectory();
    const temp = file + "." + crypto.randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(session), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  return { read, save, remove: () => rmSync(file, { force: true }) };
}

export const store = credentials(
  Bun.env.PEDICULE_CONFIG_DIR || join(homedir(), ".config", "pedicule"),
);
