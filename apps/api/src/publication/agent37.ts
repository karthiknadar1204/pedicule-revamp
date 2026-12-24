import { randomUUID } from "node:crypto";
import { PreviewError } from "./sandbox-error";

const instances = "https://api.agent37.com/v1/instances";
const relayPort = 8374;

// Ubuntu VMs lack the agent Files API. Exec caps output at 512 KiB, so transfer
// large files on a key-protected port, separate from the customer containers.
export const transferServer = String.raw`
const fs=require("node:fs"),http=require("node:http"),{pipeline}=require("node:stream");
http.createServer((req,res)=>{
  const id=req.url.slice(1);
  if(!process.env.TICKET || req.headers["x-transfer"]!==process.env.TICKET || !/^[a-f0-9-]{36}$/.test(id))return res.writeHead(403).end();
  const file="/transfer/"+id;
  res.setHeader("Cache-Control","no-store");
  if(req.method==="PUT" && Number(req.headers["content-length"])<=128*1024*1024){
    const temporary=file+"."+require("node:crypto").randomUUID();
    pipeline(req,fs.createWriteStream(temporary,{flags:"wx"}),error=>{
      if(error){fs.unlink(temporary,()=>{});return res.writeHead(500).end()}
      fs.rename(temporary,file,error=>res.writeHead(error?500:201).end());
    });
  }else if(req.method==="GET" && fs.existsSync(file)){
    res.setHeader("Content-Type","application/octet-stream");
    res.setHeader("Content-Length",fs.statSync(file).size);
    pipeline(fs.createReadStream(file),res,error=>{if(!error)fs.unlink(file,()=>{})});
  }else res.writeHead(404).end();
}).listen(Number(process.env.PORT),"0.0.0.0");
setTimeout(()=>process.exit(),900000);
`;

function quote(arg: string) {
  return "'" + arg.replaceAll("'", "'\\''") + "'";
}

async function request(url: string, init: RequestInit, timeout: number) {
  const signal = AbortSignal.timeout(timeout);
  for (let retry = 0; retry < 3 && !signal.aborted; retry++) {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      signal,
    }).catch(() => null);
    if (response?.ok || (init.method === "DELETE" && response?.status === 404))
      return response;
    await response?.body?.cancel();
    if (response && ![409, 429, 502, 503, 504].includes(response.status)) break;
    if (retry < 2 && !signal.aborted) await Bun.sleep(500 * 2 ** retry);
  }
  throw new PreviewError("SANDBOX_UNAVAILABLE");
}

export async function agent37(
  name: string,
  image: string,
  restrictions: string[],
) {
  const key = process.env.AGENT37_API_KEY;
  if (!key || !/^[a-zA-Z0-9_-]{1,255}$/.test(name))
    throw new PreviewError("SANDBOX_UNAVAILABLE");
  const auth = { Authorization: "Bearer " + key };
  const response = await request(
    instances,
    {
      method: "POST",
      headers: {
        ...auth,
        "Content-Type": "application/json",
        "Idempotency-Key": name,
      },
      body: JSON.stringify({
        name,
        template: "agent37-ubuntu",
        type: "vm",
        resources: { cpu: 4, memory: 8, disk: 12 },
        auto_sleep: true,
        idle_timeout_seconds: 600,
        auto_delete_seconds: 3600,
        auto_wake: false,
        public_ports: [],
      }),
    },
    90000,
  );
  const instance = await response.json();
  const id = instance.id;
  if (typeof id !== "string" || !/^[a-z0-9]{10}$/.test(id))
    throw new PreviewError("SANDBOX_UNAVAILABLE");
  const endpoint = instances + "/" + id;
  const ticket = randomUUID();
  const directory = "/dev/shm/pedicule-" + randomUUID();
  const headers = { "X-Agent37-Key": key };
  async function close() {
    const response = await request(
      endpoint,
      { method: "DELETE", headers: auth },
      15000,
    );
    await response.body?.cancel();
  }
  async function exec(command: string, timeout: number) {
    const response = await request(
      "https://sandbox.agent37.app/v1/instances/" + id + "/exec",
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ user: "root", name: randomUUID(), command }),
      },
      timeout + 10000,
    );
    const result = await response.json();
    if (result.exit_code !== 0)
      throw new PreviewError(
        "BUILD_FAILED",
        String(result.stderr || "").slice(-3000),
      );
    if (result.truncated || typeof result.stdout !== "string")
      throw new PreviewError("SANDBOX_UNAVAILABLE");
    return result.stdout as string;
  }
  try {
    let status = instance.status;
    const deadline = Date.now() + 90000;
    while (
      Date.now() < deadline &&
      (status === "provisioning" || status === "starting")
    ) {
      await Bun.sleep(1000);
      const current = await request(endpoint, { headers: auth }, 10000);
      status = (await current.json()).status;
    }
    if (status !== "running") throw new PreviewError("SANDBOX_UNAVAILABLE");
    const relay = [
      "docker",
      "run",
      "--rm",
      "-d",
      ...restrictions,
      "--memory=160m",
      "--publish",
      relayPort + ":" + relayPort,
      "--volume",
      directory + ":/transfer",
      "-e",
      "PORT=" + relayPort,
      "-e",
      "TICKET=" + ticket,
      image,
      "node",
      "-e",
      transferServer,
    ];
    await exec(
      "set -e; install -d -m 700 -o 1000 -g 1000 " +
        directory +
        "; " +
        relay.map(quote).join(" ") +
        "; docker pull postgres:16-alpine",
      120000,
    );
  } catch (error) {
    await close();
    throw error;
  }
  const transfer = "https://" + id + "-" + relayPort + ".agent37.app/";
  const transferHeaders = {
    ...headers,
    "X-Transfer": ticket,
    "Accept-Encoding": "identity",
  };
  async function docker(
    args: string[],
    input?: Uint8Array | string,
    timeout = 30000,
  ) {
    let stdin = "/dev/null";
    if (input !== undefined) {
      const path = randomUUID();
      const data = Buffer.from(input);
      const upload = await request(
        transfer + path,
        { method: "PUT", headers: transferHeaders, body: data },
        90000,
      );
      await upload.body?.cancel();
      stdin = directory + "/" + path;
    }
    const path = randomUUID();
    const file = directory + "/" + path;
    const command = [
      "set -e",
      "cd " + directory,
      "umask 022",
      "ulimit -f 24576",
      "timeout " +
        Math.ceil(timeout / 1000) +
        " docker " +
        args.map(quote).join(" ") +
        " < " +
        stdin +
        " > " +
        file +
        " 2>" +
        file +
        ".err || { tail -c 1600 " +
        file +
        " >&2; tail -c 2400 " +
        file +
        ".err >&2; exit 1; }",
      "rm -f " + file + ".err" + (input === undefined ? "" : " " + stdin),
      "if test $(wc -c < " +
        file +
        ") -le 250000; then base64 -w0 " +
        file +
        "; rm -f " +
        file +
        "; else echo binary; fi",
    ].join("\n");
    const result = await exec(command, timeout);
    if (result.trim() !== "binary") return Buffer.from(result, "base64");
    const download = await request(
      transfer + path,
      { headers: transferHeaders },
      30000,
    );
    const size = Number(download.headers.get("Content-Length"));
    if (!Number.isSafeInteger(size) || size <= 0 || size > 12000000) {
      await download.body?.cancel();
      throw new PreviewError("BUILD_FAILED");
    }
    const data = Buffer.from(await download.arrayBuffer());
    if (data.length !== size) throw new PreviewError("BUILD_FAILED");
    return data;
  }
  return { docker, close };
}
