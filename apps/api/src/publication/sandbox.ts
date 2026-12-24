import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import type { ConnectedRepository } from "@repo/contracts";

import { agent37 } from "./agent37";
import { buildArchive } from "./sandbox-archive";
import { PreviewError } from "./sandbox-error";
export { PreviewError } from "./sandbox-error";

const image = "node:24-bookworm-slim";
const networkLabel = "org.pedicule.preview=true";
const restrictions = [
  "--user=1000:1000",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--read-only",
  "--pids-limit=256",
  "--log-driver=none",
];
const proxy = `
const server=require("node:http").createServer((_,r)=>r.writeHead(403).end());
server.on("connect",({url},client,head)=>{
 const [host,port]=url.split(":");
 if(port!=="443"||!["registry.npmjs.org","registry.yarnpkg.com","fonts.googleapis.com","fonts.gstatic.com"].includes(host)) return client.destroy();
 const remote=require("node:net").connect(443,host,()=>{
   client.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
   remote.write(head); client.pipe(remote).pipe(client);
 });
 remote.on("error",()=>client.destroy()); client.on("error",()=>remote.destroy());
});server.listen(8080,"0.0.0.0");setTimeout(()=>process.exit(),900000);
`;
const patch = `
const fs=require('node:fs'),path=require('node:path');
for (const [file,body] of Object.entries(JSON.parse(fs.readFileSync(0,'utf8')))) {
 const dest=path.resolve(file);
 if(!dest.startsWith('/site/')||file.split('/').some(p=>!p||p.startsWith('.'))) throw Error();
 fs.mkdirSync(path.dirname(dest),{recursive:true});
 if(fs.realpathSync(path.dirname(dest))!==path.dirname(dest)) throw Error();
 if(fs.existsSync(dest)&&(!fs.lstatSync(dest).isFile()||fs.lstatSync(dest).nlink!==1)) throw Error();
 fs.writeFileSync(dest,body,{flag:fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_TRUNC|fs.constants.O_NOFOLLOW});
}
`;
const fetchLocal = `(function(){
const origin='http://127.0.0.1:'+process.argv[2];
const url=new URL(origin+process.argv[1]);
if(url.origin!==origin) throw Error();
const fs=require('node:fs');
const page=url.pathname==='/'?'/index':url.pathname;
if(fs.existsSync('.next/prerender-manifest.json') && !url.search && /^[/a-zA-Z0-9_-]+(?:[.]xml)?$/.test(page)){
 const routes=JSON.parse(fs.readFileSync('.next/prerender-manifest.json','utf8')).routes;
 const xml=page.endsWith('.xml');
 const file='.next/server/app'+page+(xml?'.body':'.html');
 if(routes[url.pathname]&&fs.existsSync(file)){
  console.log(JSON.stringify({status:200,contentType:xml?'application/xml':'text/html; charset=utf-8',location:null,static:true}));
  process.stdout.write(fs.readFileSync(file));return;
 }
}
fetch(url,{redirect:"manual",signal:AbortSignal.timeout(8000)}).then(async r=>{
 const chunks=[];let size=0;
 if(r.body) for await(const chunk of r.body){size+=chunk.length;if(size>8000000)throw Error();chunks.push(chunk)}
 console.log(JSON.stringify({status:r.status,contentType:r.headers.get("content-type")||"text/plain",location:r.headers.get("location")}));
 process.stdout.write(Buffer.concat(chunks));
}).catch(()=>process.exit(1))})();`;

function localDocker(
  args: string[],
  input?: Uint8Array | string,
  timeout = 30000,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const out: Buffer[] = [];
    let size = 0;
    let detail = "";
    const child = spawn("docker", args, {
      timeout,
      killSignal: "SIGKILL",
      stdio: "pipe",
    });
    const deadline = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new PreviewError("BUILD_FAILED", "Container command timed out."));
    }, timeout + 1000);
    child.on("error", () => {
      clearTimeout(deadline);
      reject(new PreviewError("SANDBOX_UNAVAILABLE"));
    });
    child.stdout.on("data", (data: Buffer) => {
      size += data.length;
      if (size > 12000000) child.kill("SIGKILL");
      else out.push(data);
    });
    child.stderr.on("data", (data: Buffer) => {
      detail = (detail + data.toString()).slice(-3000);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("close", (code) => {
      clearTimeout(deadline);
      if (code === 0) resolve(Buffer.concat(out));
      else
        reject(
          new PreviewError(
            "BUILD_FAILED",
            (Buffer.concat(out).toString().slice(-1600) + "\n" + detail).trim(),
          ),
        );
    });
  });
}

function publicConfig(repo: ConnectedRepository) {
  const settings =
    JSON.parse(process.env.PREVIEW_PUBLIC_ENV ?? "{}")[repo.repositoryId] ?? {};
  return Object.entries(settings).flatMap(([key, value]) =>
    /^(NEXT_PUBLIC_|VITE_|PUBLIC_|NUXT_PUBLIC_)[A-Z0-9_]+$/.test(key) &&
    typeof value === "string" &&
    value.length < 512
      ? ["-e", key + "=" + value]
      : [],
  );
}

export function sandboxProvider() {
  const selected = process.env.PUBLICATION_SANDBOX;
  if (selected === "agent37" || selected === "docker") return selected;
  if (selected === undefined && process.env.NODE_ENV !== "production")
    return "docker";
  throw new PreviewError("SANDBOX_UNAVAILABLE");
}

export async function sandbox(
  repo: ConnectedRepository,
  archive: Uint8Array,
  attempt?: string,
) {
  const backend = sandboxProvider();
  const name = "pedicule-" + randomUUID();
  const bundle = await buildArchive(archive);
  const vm =
    backend === "agent37"
      ? await agent37(
          attempt ? "pedicule-" + attempt : name,
          image,
          restrictions,
        )
      : null;
  const docker = vm?.docker ?? localDocker;
  const gateway = name + "-assets";
  const postgres = name + "-postgres";
  const password = randomUUID();
  const network = name + "-net";
  const dir = repo.report.root === "." ? "/site" : "/site/" + repo.report.root;
  const execute = (
    args: string[],
    cwd: string,
    stdin?: string | Uint8Array,
    timeout?: number,
  ) => docker(["exec", "-i", "-w", cwd, name, ...args], stdin, timeout);
  const cleanup = async () => {
    if (vm) return vm.close();
    for (const id of [name, gateway, postgres])
      await docker(["rm", "-f", id]).catch(() => undefined);
    await docker(["network", "rm", network]).catch(() => undefined);
  };
  try {
    if (!vm) {
      await docker([
        "network",
        "prune",
        "--force",
        "--filter",
        "label=" + networkLabel,
        "--filter",
        "until=20m",
      ]);
    }
    await docker([
      "network",
      "create",
      "--label",
      networkLabel,
      "--internal",
      network,
    ]);
    await docker([
      "run",
      "--rm",
      "-d",
      "--name",
      gateway,
      ...restrictions,
      "--memory=192m",
      image,
      "node",
      "-e",
      proxy,
    ]);
    await docker(["network", "connect", "--alias", "assets", network, gateway]);
    await docker([
      "run",
      "--rm",
      "-d",
      "--network",
      network,
      "--network-alias",
      "db",
      "--name",
      postgres,
      "--tmpfs",
      "/var/lib/postgresql/data",
      "--memory=256m",
      "-e",
      "POSTGRES_PASSWORD=" + password,
      "--entrypoint",
      "timeout",
      "postgres:16-alpine",
      "900",
      "docker-entrypoint.sh",
      "postgres",
    ]);
    await docker([
      "run",
      "--rm",
      "-d",
      "--name",
      name,
      "-e",
      "DATABASE_URL=postgresql://postgres:" + password + "@db:5432/postgres",
      ...restrictions,
      "--network",
      network,
      "--cpus=3",
      "--memory=5g",
      "--tmpfs",
      "/site:exec,uid=1000,gid=1000,size=2800m",
      "--tmpfs",
      "/tmp:exec,uid=1000,gid=1000,size=750m",
      "-e",
      "HOME=/tmp",
      "-e",
      "NEXT_TELEMETRY_DISABLED=1",
      "-e",
      "npm_config_maxsockets=18",
      "-e",
      "npm_config_fetch_timeout=120000",
      "-e",
      "CI=1",
      "-e",
      "NODE_USE_ENV_PROXY=1",
      "-e",
      "HTTPS_PROXY=http://assets:8080",
      "-e",
      "NO_PROXY=localhost,127.0.0.1",
      "-e",
      "RAYON_NUM_THREADS=3",
      "-e",
      "UV_THREADPOOL_SIZE=4",
      ...publicConfig(repo),
      image,
      "sleep",
      "900",
    ]);
    await execute(
      [
        "tar",
        "-xzf",
        "-",
        "--strip-components=1",
        "--no-same-owner",
        "--no-same-permissions",
      ],
      "/site",
      bundle,
    );
    const tool = (
      await execute(
        [
          "node",
          "-e",
          `const fs=require("fs");const pkg=require("./package.json");const supported=["package-lock.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb"].find(f=>fs.existsSync(f));console.log(JSON.stringify({lock:supported,build:pkg.scripts?.build,start:pkg.scripts?.start,preview:pkg.scripts?.preview}))`,
        ],
        dir,
      )
    ).toString();
    const config = JSON.parse(tool);
    if (!config.lock || !config.build || (!config.start && !config.preview))
      throw new PreviewError("UNSUPPORTED_BUILD");
    const manager = config.lock.startsWith("bun")
      ? "bun"
      : config.lock.split(/[-.]/)[0] === "package"
        ? "npm"
        : config.lock.split(/[-.]/)[0];
    const prefix =
      manager === "npm"
        ? ["npm"]
        : manager === "bun"
          ? ["npx", "--yes", "--package=bun", "--", "bun"]
          : ["corepack", manager];
    const install =
      manager === "npm"
        ? [
            "ci",
            "--ignore-scripts",
            "--no-fund",
            "--no-audit",
            "--fetch-retries=2",
          ]
        : ["install", "--frozen-lockfile", "--ignore-scripts"];
    const installLocked = () =>
      execute([...prefix, ...install], dir, undefined, 240000);
    try {
      await installLocked();
    } catch (error) {
      if (
        !(error instanceof PreviewError) ||
        !/EIDLETIMEOUT|ETIMEDOUT|ECONNRESET|EAI_AGAIN/.test(error.diagnostics)
      )
        throw error;
      await installLocked();
    }
    async function compile(files: Record<string, string>) {
      await execute(["node", "-e", patch], "/site", JSON.stringify(files));
      const webpack =
        config.build.trim() === "next build" ? ["--", "--webpack"] : [];
      await execute(
        [...prefix, "run", "build", ...webpack],
        dir,
        undefined,
        240000,
      );
    }
    let port = 3000;
    async function build(files: Record<string, string>) {
      port++;
      await compile(files);
      const command = config.start ? "start" : "preview";
      const args = command === "preview" ? ["--", "--port", String(port)] : [];
      await docker([
        "exec",
        "-d",
        "-w",
        dir,
        "-e",
        "PORT=" + port,
        name,
        ...prefix,
        "run",
        command,
        ...args,
      ]);
      await execute(
        [
          "node",
          "-e",
          `const net = require("node:net");
        const deadline = Date.now() + 20000;
        function ready(){
          const socket = net.connect(Number(process.argv[1]),"127.0.0.1");
          socket.once("connect",()=>socket.end());
          socket.once("error",()=>{
            if(Date.now()>deadline)process.exit(1);
            setTimeout(ready,150);
          });
        }
        ready();`,
          String(port),
        ],
        dir,
      );
    }
    async function read(path: string) {
      if (!path.startsWith("/") || path.startsWith("//"))
        throw new PreviewError("INVALID_PATH");
      const raw = await execute(
        ["node", "-e", fetchLocal, path, String(port)],
        dir,
      );
      const split = raw.indexOf(10);
      const meta = JSON.parse(raw.subarray(0, split).toString()) as {
        status: number;
        contentType: string;
        location: string | null;
        static?: boolean;
      };
      return { ...meta, body: raw.subarray(split + 1) };
    }
    return { compile, build, read, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
export type Sandbox = Awaited<ReturnType<typeof sandbox>>;
