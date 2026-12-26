import { inspectPage } from "./browser-audit";
import { type ArticleExpectation, verify } from "./verify";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import { archive, tree } from "./prepare";
import type { Prepared } from "./build";
import { PreviewError, type Docker } from "./docker";

export type PreviewMode = "server" | "prerender" | "static";
type Viewport = { width: number; height: number };
export type PreviewCapture = Viewport & {
  path: string;
  mode: PreviewMode;
  status: number;
  title: string;
  heading: string;
  canonical: string | null;
  links: string[];
  overflow: number;
  image: Buffer;
  issues?: string[];
  warnings?: string[];
  checks?: string[];
};

const detect = String.raw`
const fs=require("node:fs"),path=require("node:path");
const routes=JSON.parse(process.argv[1]);
const built=process.argv[2]==='yes';
const manifest='.next/prerender-manifest.json';
const exists=name=>fs.existsSync(name)&&fs.statSync(name).isFile();
const page=p=>p==='/'?'/index':p.replace(/\/$/,'');
if(!built)console.log("static .");
else if(exists(manifest)&&routes.every(route=>Object.hasOwn(JSON.parse(fs.readFileSync(manifest,'utf8')).routes,route)&&exists('.next/server/app'+page(route)+'.html')))console.log("prerender .next/server/app");
else {
 const target=['dist','build','out','.output/public','public'].find(dir=>exists(path.join(dir,'index.html')));
 console.log(target?'static '+target:'server .');
}
`;
const serve = String.raw`
const fs=require("node:fs"),path=require("node:path");
const dir=process.argv[1],next=process.argv[2]==="prerender";
const types={html:"text/html; charset=utf-8",css:"text/css",js:"text/javascript",mjs:"text/javascript",json:"application/json",png:"image/png",gif:"image/gif",svg:"image/svg+xml",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",avif:"image/avif",woff:"font/woff",woff2:"font/woff2",ico:"image/x-icon",xml:"text/xml"};
require("node:http").createServer((req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  const raw=next&&url.pathname==='/_next/image'?url.searchParams.get('url'):url.pathname;
  if(!raw||!raw.startsWith('/'))return res.writeHead(404).end();
  const clean=decodeURIComponent(raw).slice(1).replace(/\/$/,"");
  if(clean.includes("\\")||clean.split('/').some(v=>v.startsWith('.')))return res.writeHead(404).end();
  const file=next&&clean.startsWith("_next/static/")?[".next/"+clean.slice(6)]:[path.join(dir,clean),path.join(dir,clean+'.html'),path.join(dir,clean,'index.html'),...(next?[path.join('public',clean)]:[])];
  const target=file.find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()&&fs.realpathSync(p).startsWith(process.cwd()+'/'));
  if(!target)return res.writeHead(404).end();
  res.setHeader("content-type",types[path.extname(target).slice(1)]||"application/octet-stream");
  fs.createReadStream(target).on("error",()=>res.destroy()).pipe(res);
 }catch{res.writeHead(400).end()}
}).listen(Number(process.env.PORT),'127.0.0.1');
`;
const ready = String.raw`
const net=require("node:net");
const end=Date.now()+25000;
function probe(){
 const socket=net.connect(3000,"127.0.0.1");
 socket.on("connect",()=>socket.end());
 socket.on("error",()=>Date.now()>end?process.exit(1):setTimeout(probe,200));
}
probe();
`;

export async function start(
  box: Prepared,
  docker: Docker,
  routes: string[],
  environment: string[],
) {
  const { dir, plan, exec, name } = box;
  const result = (
    await exec(dir, [
      "node",
      "-e",
      detect,
      JSON.stringify(routes),
      plan ? "yes" : "no",
    ])
  )
    .toString()
    .trim();
  const [mode, folder] = result.split(" ");
  if (
    (mode !== "server" && mode !== "static" && mode !== "prerender") ||
    !folder
  )
    throw new PreviewError("UNSUPPORTED_BUILD");
  if (mode === "server" && !plan?.start)
    throw new PreviewError("UNSUPPORTED_PREVIEW");
  const command =
    mode === "server"
      ? [
          plan!.tool,
          "run",
          plan!.start!,
          ...(plan!.start === "preview"
            ? [...(plan!.manager === "npm" ? ["--"] : []), "--port", "3000"]
            : []),
        ]
      : ["node", "-e", serve, folder, mode];
  await docker([
    "exec",
    "-d",
    "-w",
    dir,
    name,
    "env",
    ...environment,
    "PORT=3000",
    "HOST=127.0.0.1",
    ...command,
  ]);
  await exec(dir, ["node", "-e", ready]);
  return mode;
}
const render = String.raw`
const {chromium}=require('/tmp/pw');
const inspect=${inspectPage};
const input=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage']});
 const origin="http://127.0.0.1:3000";
 try{
  for(const path of input.routes)for(const viewport of input.viewports){
   const context=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:"reduce",serviceWorkers:"block",colorScheme:"light"});
   await context.route("**/*",route=>{
    const request=route.request(), url=new URL(request.url());
    if(input.article&&!["GET","HEAD"].includes(request.method()))return route.abort();
    if(url.origin===origin)return route.continue();
    if(input.article&&request.isNavigationRequest()&&url.origin===new URL(input.article.url).origin)return route.fulfill({status:302,headers:{location:origin+url.pathname}});
    return route.abort();
   });
   const page=await context.newPage();
   const response=await page.goto(origin+path,{waitUntil:"domcontentloaded",timeout:15000});
   if(input.article)await page.locator("h1,main,article").first().waitFor({state:"visible",timeout:3000}).catch(()=>{});
   await page.evaluate(async review=>{
    const images=review?[...document.images].filter(i=>i.getBoundingClientRect().top<innerHeight).slice(0,30):[];
    await Promise.race([Promise.allSettled([document.fonts.ready,...images.map(i=>i.decode())]),new Promise(resolve=>setTimeout(resolve,3000))]);
   },!!input.article);
   const details=await page.evaluate(()=>({
    title:document.title.slice(0,300),
    heading:(document.querySelector("h1")?.innerText??"").slice(0,500),
    canonical:document.querySelector('link[rel=canonical]')?.href.slice(0,1500)??null,
    overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
    links:[...new Set([...document.links].filter(a=>a.origin===location.origin).map(a=>a.pathname.slice(0,512)))].slice(0,80)
   }));
   const image=await page.screenshot({type:"png",animations:"disabled",timeout:15000});
   const observation=input.article?await inspect(page,path,input.article):undefined;
   console.log(JSON.stringify({observation,path,...viewport,status:response.status(),...details,image:image.toString("base64")}));
   await context.close();
  }
 }finally{await browser.close()}
})();
`;

export async function capture(
  box: Prepared,
  docker: Docker,
  routes: string[],
  viewports: Viewport[],
  mode: PreviewMode,
  article: ArticleExpectation | undefined,
): Promise<PreviewCapture[]> {
  const { name, isolated } = box;
  const browser = name + "-browser";
  const module = createRequire(import.meta.url).resolve(
    "playwright-core/package.json",
  );
  const core = await tree(dirname(module));
  const version = JSON.parse(core.get("package.json")!.toString()).version;
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new PreviewError("SANDBOX_UNAVAILABLE");
  await docker(
    [
      "run",
      ...isolated,
      "--name",
      browser,
      "--network=container:" + name,
      "--memory=1200m",
      "--cpus=2",
      "--user=1000:1000",
      "--tmpfs=/tmp:exec,uid=1000,gid=1000,size=600m",
      "-e",
      "HOME=/tmp",
      "mcr.microsoft.com/playwright:v" + version + "-noble",
      "sleep",
      "240",
    ],
    undefined,
    300000,
  );
  await docker(
    [
      "exec",
      "-i",
      browser,
      "sh",
      "-ec",
      "mkdir /tmp/pw && tar -xf - -C /tmp/pw",
    ],
    await archive(core),
  );
  const data = await docker(
    ["exec", "-i", browser, "node", "-e", render],
    JSON.stringify({ routes, viewports, article }),
    180000,
  );
  const shots = data
    .toString()
    .trim()
    .split("\n")
    .map((line) => {
      const parsed = JSON.parse(line);
      return { ...parsed, mode, image: Buffer.from(parsed.image, "base64") };
    });
  if (
    shots.length !== routes.length * viewports.length ||
    shots.some((row) => !row.image.length)
  )
    throw new PreviewError("CAPTURE_FAILED");
  if (article) verify(shots, article);
  return shots;
}
