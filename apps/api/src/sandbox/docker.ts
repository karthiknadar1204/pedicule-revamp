import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

export type Docker = (
  args: string[],
  input?: string | Uint8Array,
  timeout?: number,
) => Promise<Buffer>;

export class PreviewError extends Error {
  constructor(
    readonly code: string,
    readonly diagnostics?: string,
  ) {
    super(code);
  }
}

export const localDocker: Docker = (args, input, timeout) =>
  new Promise((resolve, reject) => {
    const buffers: Buffer[] = [];
    let size = 0;
    let detail = "";
    const child = spawn("docker", args, { stdio: "pipe" });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new PreviewError("SANDBOX_TIMEOUT"));
    }, timeout ?? 30000);
    child.on("error", () => {
      clearTimeout(timer);
      reject(new PreviewError("SANDBOX_UNAVAILABLE"));
    });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 24000000) child.kill("SIGKILL");
      else buffers.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      detail = (detail + chunk.toString()).slice(-3000);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(Buffer.concat(buffers));
      const output = (
        Buffer.concat(buffers).toString().slice(-1800) +
        "\n" +
        detail
      ).trim();
      reject(
        new PreviewError(
          /cannot connect to the docker daemon|failed to connect to the docker api|is the docker daemon running/i.test(
            output,
          )
            ? "SANDBOX_UNAVAILABLE"
            : "BUILD_FAILED",
          output,
        ),
      );
    });
  });

export const image = "node:24-bookworm-slim";
export const restrictions = [
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--read-only",
  "--pids-limit=256",
  "--log-driver=none",
];
export function names(id: string) {
  if (!id) throw new PreviewError("INVALID_SANDBOX_ID");
  const digest = createHash("sha256").update(id).digest("hex");
  return {
    name: "pedicule-check-" + digest.slice(0, 24),
    label: "org.pedicule.inspection=" + digest,
  };
}

export async function clean(id: string, docker: Docker) {
  const { label } = names(id);
  for (const [kind, list] of [
    ["container", "ls"],
    ["network", "ls"],
  ] as const) {
    const rows = (
      await docker([
        kind,
        list,
        kind === "container" ? "-aq" : "-q",
        "--filter",
        "label=" + label,
      ])
    )
      .toString()
      .trim();
    if (!rows) continue;
    const ids = rows.split(/\s+/);
    if (ids.some((value) => !/^[0-9a-f]{12,64}$/.test(value)))
      throw new PreviewError("CLEANUP_FAILED");
    await docker([kind, "rm", ...(kind === "container" ? ["-f"] : []), ...ids]);
  }
}
export const cleanupSandbox = (id: string) => clean(id, localDocker);

export const installProxy = String.raw`
const http=require("node:http"),net=require("node:net");
const server=http.createServer((_,res)=>res.writeHead(403).end());
server.on("connect",({url},client,head)=>{
  if(!["registry.npmjs.org:443","registry.yarnpkg.com:443"].includes(url))return client.destroy();
  const remote=net.connect(443,url.slice(0,-4),()=>{
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    remote.write(head);
    client.pipe(remote).pipe(client);
  });
  remote.on("error",()=>client.destroy());
  client.on("error",()=>remote.destroy());
});
server.listen(8080,"0.0.0.0");
setTimeout(()=>process.exit(),600000);
`;
