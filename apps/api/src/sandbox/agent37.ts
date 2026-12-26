import { randomUUID } from "node:crypto";
import {
  image,
  names,
  PreviewError,
  restrictions,
  type Docker,
} from "./docker";

const instances = "https://api.agent37.com/v1/instances";
const relayPort = 8374;

export const transferServer = String.raw`
const fs=require("node:fs"),http=require("node:http"),{pipeline}=require("node:stream");
http.createServer((req,res)=>{
  const id=req.url.slice(1);
  if(!process.env.TICKET || req.headers["x-transfer"]!==process.env.TICKET || !/^[a-f0-9-]{36}$/.test(id))return res.writeHead(403).end();
  const file="/transfer/"+id;
  res.setHeader("Cache-Control","no-store");
  if(req.method==="PUT" && Number(req.headers["content-length"])<=320*1024*1024){
    const temporary=file+"."+require("node:crypto").randomUUID();
    pipeline(req,fs.createWriteStream(temporary,{flags:"wx"}),error=>{
      if(error){fs.unlink(temporary,()=>{});return res.writeHead(500).end()}
      fs.rename(temporary,file,error=>res.writeHead(error?500:201).end());
    });
  }else if(req.method==="GET"){
    const sending=file+"."+require("node:crypto").randomUUID();
    try{fs.renameSync(file,sending)}catch{return res.writeHead(404).end()}
    res.setHeader("Content-Type","application/octet-stream");
    res.setHeader("Content-Length",fs.statSync(sending).size);
    pipeline(fs.createReadStream(sending),res,()=>fs.unlink(sending,()=>{}));
  }else res.writeHead(404).end();
}).listen(Number(process.env.PORT),"0.0.0.0");
setTimeout(()=>process.exit(),1800000);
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

function instanceUrl(id: string) {
  if (typeof id !== "string" || !/^[a-z0-9]{10}$/.test(id))
    throw new PreviewError("SANDBOX_UNAVAILABLE");
  return instances + "/" + id;
}

async function remove(id: string, key: string) {
  const response = await request(
    instanceUrl(id),
    { method: "DELETE", headers: { Authorization: "Bearer " + key } },
    15000,
  );
  await response.body?.cancel();
}

export async function discardAgent37(job: string, key: string) {
  const { name, label } = names(job);
  const response = await request(
    instances,
    { headers: { Authorization: "Bearer " + key } },
    15000,
  );
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new PreviewError("CLEANUP_FAILED");
  for (const instance of data) {
    if (instance.name === name && instance.metadata?.inspection === label)
      await remove(instance.id, key);
  }
}

export async function agent37(job: string, key: string) {
  const { name, label } = names(job);
  await discardAgent37(job, key);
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
        metadata: { inspection: label },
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
  const endpoint = instanceUrl(id);
  const ticket = randomUUID();
  const directory = "/dev/shm/pedicule-" + randomUUID();
  const headers = { "X-Agent37-Key": key };
  const close = () => remove(id, key);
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
      "--user=1000:1000",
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
      "set -e; timeout 30 sh -c 'until docker info >/dev/null 2>&1; do sleep 1; done'; install -d -m 700 -o 1000 -g 1000 " +
        directory +
        "; " +
        relay.map(quote).join(" "),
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
  const docker: Docker = async (args, input, limit) => {
    const timeout = limit ?? 30000;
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
      "ulimit -f 46875",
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
    if (!Number.isSafeInteger(size) || size <= 0 || size > 24000000) {
      await download.body?.cancel();
      throw new PreviewError("BUILD_FAILED");
    }
    const data = Buffer.from(await download.arrayBuffer());
    if (data.length !== size) throw new PreviewError("BUILD_FAILED");
    return data;
  };
  return { docker, close };
}
