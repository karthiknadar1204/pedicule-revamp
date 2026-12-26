import { fonts } from "./fonts";
import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import {
  image,
  installProxy,
  restrictions,
  type Docker,
  names,
  PreviewError,
} from "./docker";
import { archive, buildPlan, tree } from "./prepare";

const tmp = "--tmpfs=/tmp:exec,uid=1000,gid=1000,size=1050m";
const site = "/site";
const local = (root: string) => posix.join(site, root);
const extract = ["tar", "-xf", "-", "--no-same-owner", "--no-same-permissions"];
export async function prepare(
  docker: Docker,
  id: string,
  directory: string,
  root: string,
  publicConfig: Record<string, string>,
) {
  const files = await tree(directory);
  const plan = buildPlan(files, root);
  const { name, label } = names(id);
  const network = name + "-net";
  const gateway = name + "-gateway";
  const isolated = ["--rm", "-d", "--label", label, ...restrictions];
  const settings = Object.entries(publicConfig).flatMap(([key, value]) => {
    if (
      !/^(NEXT_PUBLIC_|VITE_|PUBLIC_|NUXT_PUBLIC_)[A-Z0-9_]+$/.test(key) ||
      typeof value !== "string" ||
      value.length > 1024 ||
      /\p{Cc}/u.test(value)
    )
      throw new PreviewError("INVALID_PUBLIC_CONFIGURATION");
    return ["-e", key + "=" + value];
  });
  const exec = (
    cwd: string,
    args: string[],
    input?: Uint8Array | string,
    timeout?: number,
  ) => docker(["exec", "-i", "-w", cwd, name, ...args], input, timeout);
  if (plan) {
    await docker([
      "network",
      "create",
      "--label",
      label,
      "--internal",
      "--opt",
      "com.docker.network.bridge.gateway_mode_ipv4=isolated",
      network,
    ]);
    await docker(
      [
        "run",
        ...isolated,
        "--user=1000:1000",
        "--memory=192m",
        "--name",
        gateway,
        image,
        "node",
        "-e",
        installProxy,
      ],
      undefined,
      180000,
    );
    await docker([
      "network",
      "connect",
      "--alias",
      "registry",
      network,
      gateway,
    ]);
  }
  await docker(
    [
      "run",
      ...isolated,
      "--user=1000:1000",
      "--name",
      name,
      "--network",
      plan ? network : "none",
      "--memory=5g",
      "--cpus=3",
      tmp,
      "--tmpfs=/site:exec,uid=1000,gid=1000,size=2800m",
      "-e",
      "HOME=/tmp",
      "-e",
      "NEXT_TELEMETRY_DISABLED=1",
      "-e",
      "CI=1",
      "-e",
      "RAYON_NUM_THREADS=3",
      "-e",
      "UV_THREADPOOL_SIZE=4",
      "-e",
      "PATH=/tmp/pm/node_modules/.bin:/tmp/pm:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      ...settings,
      image,
      "sleep",
      "900",
    ],
    undefined,
    180000,
  );
  if (plan) {
    const dependency = (args: string[]) =>
      exec(
        local(plan.current),
        [
          "env",
          "HTTPS_PROXY=http://registry:8080",
          "HTTP_PROXY=http://registry:8080",
          "https_proxy=http://registry:8080",
          "http_proxy=http://registry:8080",
          "NODE_USE_ENV_PROXY=1",
          "npm_config_maxsockets=24",
          "npm_config_libc=glibc",
          "npm_config_fetch_timeout=300000",
          "npm_config_fetch_retries=1",
          "YARN_ENABLE_SCRIPTS=false",
          ...args,
        ],
        undefined,
        420000,
      );
    await exec(site, extract, await archive(plan.manifests));
    if (plan.dependency) {
      await dependency([
        "npm",
        "install",
        "--prefix",
        "/tmp/pm",
        "--ignore-scripts",
        "--no-package-lock",
        "--no-audit",
        "--no-fund",
        plan.dependency,
      ]);
      if (plan.manager === "bun")
        await exec("/tmp/pm", [
          "node",
          "-e",
          'const fs=require("node:fs"),d="node_modules/@oven/bun-linux-"+(process.arch==="arm64"?"aarch64":"x64")+"/bin/bun";fs.symlinkSync(d,"bun");fs.chmodSync(d,0o755)',
        ]);
    }
    await dependency([plan.tool, ...plan.install]);
    await docker(["network", "disconnect", network, name]);
    await docker(["rm", "-f", gateway]);
    await docker(["network", "rm", network]);
  }
  await exec(site, extract, await archive(files));
  return { exec, files, plan, dir: local(root), name, isolated };
}

export type Prepared = Awaited<ReturnType<typeof prepare>>;

export async function compile(box: Prepared, docker: Docker) {
  const { files, plan, dir, exec, name, isolated } = box;
  const environment: string[] = [];
  if (!plan) return environment;
  if (
    [...files].some(
      ([key, data]) => /\.[jt]sx?$/.test(key) && data.includes("DATABASE_URL"),
    )
  ) {
    const pass = randomUUID();
    await docker(
      [
        "run",
        ...isolated,
        "--name",
        name + "-db",
        "--network=container:" + name,
        "--memory=320m",
        "--user=70:70",
        "--tmpfs=/var/lib/postgresql/data:uid=70,gid=70,size=128m",
        "--tmpfs=/var/run/postgresql:uid=70,gid=70,size=8m",
        "--tmpfs=/tmp:uid=70,gid=70,size=8m",
        "-e",
        "POSTGRES_PASSWORD=" + pass,
        "--entrypoint",
        "timeout",
        "postgres:16-alpine",
        "900",
        "docker-entrypoint.sh",
        "postgres",
      ],
      undefined,
      90000,
    );
    await docker([
      "exec",
      name + "-db",
      "sh",
      "-ec",
      "until pg_isready -U postgres -h 127.0.0.1;do sleep 1;done",
    ]);
    environment.push(
      "DATABASE_URL=postgresql://postgres:" + pass + "@127.0.0.1:5432/postgres",
    );
  }
  const cached = await fonts(box);
  const args =
    cached.length && plan.build.trim() === "next build"
      ? [...(plan.manager === "npm" ? ["--"] : []), "--webpack"]
      : [];
  await exec(
    dir,
    ["env", ...cached, ...environment, plan.tool, "run", "build", ...args],
    undefined,
    420000,
  );
  return environment;
}
