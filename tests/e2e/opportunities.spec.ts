import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { verifyBriefExport } from "./brief-export.js";
import { fitsPhone } from "./traffic-fixtures.js";

function discoveryProject(
  user: { id: string; name: string; email: string },
  activate: boolean,
) {
  for (const uri of [env.DATABASE_URL, env.DATABASE_URL_UNPOOLED])
    if (!uri || !["127.0.0.1", "localhost"].includes(new URL(uri).hostname))
      throw new Error("Opportunity fixtures require local PostgreSQL");
  const output = execFileSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    import {randomBytes} from "node:crypto";
    import {openDatabase, workspaceService, siteService, libraryService, googleService, contentService, replenishContent} from "./src";
    import {readDatabaseConfig} from "@repo/config";
    import {challenges} from "./src/site-schema";
    import {tasks} from "./src/task-schema";
    import {crawls,crawlPages,siteContentVersions} from "./src/crawl-schema";
    import {keywordRuns} from "./src/keyword-schema";
    const api = openDatabase(readDatabaseConfig(process.env));
    const owner = openDatabase({DATABASE_URL:process.env.DATABASE_URL_UNPOOLED,DATABASE_POOL_MAX:1});
    const {user,activate} = await Bun.stdin.json();
    try {
      const work = workspaceService(api,user);
      const {id:w} = await work.createWorkspace("Studio");
      const {id:p} = await work.createProject(w,"Dawn");
      const {id:other} = await work.createProject(w,"Other");
      const scope = {workspaceId:w,projectId:p};
      const site = siteService(api,user,w,p);
      const url = "https://dawn.invalid/";
      const page = url+"product-photo-editor";
      const title = "Product photo editor";
      const description = "Edit product photos for online sellers.";
      await site.add({url});
      await site.save({company:"Dawn",market:"United States",language:"en",timeZone:"UTC",
        reviewed:true,products:["Dawn Product Photo Editor"],description:title,exclusions:[],subdomains:[]});
      const now = new Date();
      await owner.db.insert(challenges).values({...scope,hostname:"dawn.invalid",
        value:crypto.randomUUID(),method:"dns",verifiedAt:now,checkedAt:now});
      const library = libraryService(api,user,w,p);
      const {id:buyerId} = await library.saveLabel("buyers",null,{name:"Sellers",evidence:""});
      const {id:topicId} = await library.saveLabel("topics",null,{name:title,evidence:""});
      const {products} = await library.get();
      for (const text of ["Which product photo editor is best for sellers?","What product photo editor can sellers use?"]) {
        const {id,revision} = await library.create({text,productId:products[0].id,buyerId,topicId,
          market:"United States",language:"en",journey:"decision",intent:"Buy",constraints:"",
          targetUrl:page,source:"manual",track:"monitoring",evidence:""});
        await library.review({items:[{id,revision}],status:"approved"});
      }
      const taskId = crypto.randomUUID();
      await owner.db.insert(tasks).values({...scope,id:taskId,requesterId:user.id,
        requestKey:crypto.randomUUID(),kind:"site_crawl",period:"all",status:"completed",result:{},finishedAt:now});
      await owner.db.insert(crawls).values({...scope,taskId,checkpoint:{url,exclusions:[],
        initialized:true,pending:[],skipped:[],sitemaps:[],sitemapUrls:[],truncated:false}});
      const data = {url:page,title,description,canonical:page,language:"en",purpose:"product",
        headings:[title],subject:title,links:[],fingerprint:"a".repeat(64),text:description,
        facts:[{kind:"feature",value:"Edit product photos",evidence:description,source:page}]};
      const version = {...scope,url:page,version:1};
      await owner.db.insert(siteContentVersions).values({...version,data});
      await owner.db.insert(crawlPages).values({...version,taskId});
      const keyword = title.toLowerCase();
      const receipt = {id:crypto.randomUUID(),status:"complete",code:20000,costMicros:12120,
        metrics:[{keyword,volume:1300,difficulty:8,intent:"transactional"}]};
      await owner.db.insert(keywordRuns).values({...scope,actorId:user.id,connectionId:crypto.randomUUID(),
        domain:"dawn.invalid",version:1,country:"US",status:"complete",
        settings:"dataforseo:google:en:suggestions20:related10:desktop10:v1",period:now.toISOString().slice(0,7),
        steps:[{operation:"overview",keywords:[keyword],estimate:12120,receipts:[receipt]}],
        reservedMicros:0,reservedUnits:0,spentUnits:1,spentMicros:12120});
      if (activate) {
        const home = {...version,url};
        const restore = "Photo restoration";
        await owner.db.insert(siteContentVersions).values({...home,data:{...data,url,canonical:url,
          purpose:"home",title:restore,subject:restore,headings:[restore],description:restore,
          links:[page],facts:[],text:"Photo restoration fixes scratches on old photographs."}});
        await owner.db.insert(crawlPages).values({...home,taskId});
        const google=googleService(api,user,w,p,randomBytes(32).toString("base64"));
        const grant=await google.connect({subject:crypto.randomUUID(),email:user.email,
          services:["search"],scopes:["webmasters.readonly"],accessToken:crypto.randomUUID(),
          refreshToken:crypto.randomUUID(),expiresAt:new Date(Date.now()+3600000)},["search"]);
        const link=await google.link(grant,{service:"search",id:"sc-domain:dawn.invalid",name:"Dawn",
          siteUrl:url,timeZone:"America/Los_Angeles",streamId:null});
        const db=owner.db.$client;
        await db.query("update property_links set date_from=current_date-27,date_to=current_date where id=$1",[link]);
        await db.query("insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions,position) values ($1,$2,$3,current_date,'pairs',$4,$5,'usa','DESKTOP',$6,true,2,44,8)", [w,p,link,restore.toLowerCase(),url,crypto.randomUUID()]);
        const repository = {installationId:455,repositoryId:963,fullName:"dawn/site",branch:"main",sha:"a".repeat(40),
          report:{status:"blog_required",reason:"No blog yet.",framework:"Next.js",packageManager:"bun",root:".",
          layout:"Single app",format:"MDX",directory:null,styling:"Tailwind CSS",metadata:"Next.js metadata",
          media:"public",validation:["build"],deployment:"Vercel",protectedBranch:false,identity:["dawn.invalid"],conflicts:[]}};
        await contentService(api,user,w,p).connect(repository,null);
        const launchId=crypto.randomUUID();
        await owner.db.insert(tasks).values({...scope,id:launchId,requesterId:user.id,
          requestKey:crypto.randomUUID(),kind:"content_launch",period:"all",status:"completed",result:{},finishedAt:now});
        await db.query("update content_connections set launch_id=$1 where workspace_id=$2 and project_id=$3",[launchId,w,p]);
        await Promise.all([replenishContent(api,launchId),replenishContent(api,launchId)]);
      }
      console.log(JSON.stringify({w,p,other}));
    } finally {
      await Promise.all([owner.close(),api.close()]);
    }
    `,
    ],
    {
      cwd: new URL("../../packages/db/", import.meta.url),
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
      },
      input: JSON.stringify({ user, activate }),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!) as {
    w: string;
    p: string;
    other: string;
  };
}

async function verifyDrawer(page: Page, dialog: Locator) {
  const url = page.url();
  await expect(dialog).toHaveCSS("right", "0px");
  await expect(dialog).toHaveCSS("height", page.viewportSize()!.height + "px");
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect((await dialog.boundingBox())!.x).toBeGreaterThan(12);
  await page.mouse.click(12, 140);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(url);
}

test("30 · Opportunities group related buyer questions with saved demand and verified website evidence", async ({
  browser,
  context,
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-opportunities");
  const outsider = await browser.newContext({ baseURL });
  try {
    await withSession(context, async ({ user }) => {
      const { w, p, other } = discoveryProject(user, false);
      const endpoint = (project: string) =>
        "/api/v1/workspaces/" + w + "/projects/" + project + "/opportunities";
      const content = (project: string) =>
        "/content?workspace=" + w + "&project=" + project;
      expect((await request.get(endpoint(p))).status()).toBe(401);
      await withSession(outsider, async () => {
        expect((await outsider.request.get(endpoint(p))).status()).toBe(404);
      });
      expect(
        (await page.request.get(endpoint(p) + "?country=USA")).status(),
      ).toBe(400);
      const report = async (project: string, country: string) => {
        const response = await page.request.get(
          endpoint(project) + "?country=" + country,
        );
        await expect(response).toBeOK();
        return response.json();
      };
      const us = await report(p, "US");
      expect(us).toMatchObject({
        country: "US",
        pages: 1,
        domain: "dawn.invalid",
        keywordCount: 1,
        questionCount: 2,
      });
      expect(us.topics).toHaveLength(1);
      const [topic] = us.topics;
      expect(topic.action).toBe("improve");
      expect(topic.score).toBeGreaterThan(0);
      expect(topic.score).toBe(
        topic.factors.reduce(
          (sum: number, factor: { points: number }) => sum + factor.points,
          0,
        ),
      );
      expect(topic.questions).toHaveLength(2);
      expect(topic.keywords[0]).toMatchObject({
        keyword: "product photo editor",
        volume: 1300,
        difficulty: 8,
      });
      expect(topic.pages[0].url).toBe(
        "https://dawn.invalid/product-photo-editor",
      );
      expect((await report(p, "US")).topics).toEqual(us.topics);
      expect(await report(p, "IN")).toMatchObject({
        country: "IN",
        keywordCount: 0,
        researchedAt: null,
        questionCount: 2,
      });
      expect(await report(other, "US")).toMatchObject({
        topics: [],
        questionCount: 0,
        pages: 0,
        keywordCount: 0,
      });

      await page.goto(content(p) + "&view=keywords&country=US");
      await page
        .getByRole("link", { name: "Opportunities", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Recommended", exact: true })
        .click();
      const row = page.getByRole("button", {
        name: "Inspect " + topic.title,
        exact: true,
      });
      await expect(row).toContainText("2 buyer questions");
      await expect(row).toContainText("Improve page");
      await row.click();
      const dialog = page.getByRole("dialog", {
        name: topic.title,
        exact: true,
      });
      await verifyDrawer(page, dialog);
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toBeHidden();
      await expect(row).toBeFocused();
      await page.setViewportSize({ width: 390, height: 844 });
      await fitsPhone(page);
      await row.click();
      await expect(dialog).toHaveCSS("width", "390px");
      await expect(dialog.getByText(topic.score + " pts")).toBeVisible();
      await expect(
        dialog.getByText(topic.nextStep, { exact: true }),
      ).toBeVisible();
      for (const heading of [
        "Priority score",
        "Website pages",
        "Buyer questions",
        "Keyword demand",
      ])
        await expect(
          dialog.getByRole("heading", { name: heading }),
        ).toBeVisible();
      for (const question of topic.questions)
        await expect(
          dialog.getByText(question.text, { exact: true }),
        ).toBeVisible();
      const demand = dialog.getByText("1,300 monthly searches · Difficulty 8");
      await demand.scrollIntoViewIfNeeded();
      await expect(demand).toBeInViewport();
      await expect(
        dialog.getByRole("button", { name: "Close" }),
      ).toBeInViewport();
      await expect(dialog.getByRole("link").first()).toHaveAttribute(
        "href",
        topic.pages[0].url,
      );
      await fitsPhone(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      const country = page.getByRole("combobox", { name: "Country" });
      await country.click();
      await page.getByRole("option", { name: "India", exact: true }).click();
      await expect(country).toContainText("India");
      const research = page.getByRole("link", {
        name: "Keyword research",
        exact: true,
      });
      await expect(research).toHaveAttribute("href", /country=IN/);
      await expect(page.getByText(/1,300 monthly searches/)).toHaveCount(0);
      await research.click();
      await expect(
        page.getByRole("heading", { name: "Keyword research" }),
      ).toBeVisible();
      await expect(country).toContainText("India");
      await page.goto(content(other) + "&view=opportunities");
      await expect(
        page.getByRole("link", { name: "Content setup", exact: true }),
      ).toBeVisible();
      await expect(row).toHaveCount(0);
    });
  } finally {
    await outsider.close();
    await stop();
  }
});
test.use({ trace: "off" });

test.describe("31 · Content queue", () => {
  test("automatic briefs retain evidence across web and MCP, including after queue changes", async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(90_000);
    const stop = await startApi("e2e-content-queue");
    try {
      await withSession(context, async ({ user }) => {
        const { w, p, other } = discoveryProject(user, true);
        const queue =
          "/api/v1/workspaces/" + w + "/projects/" + p + "/content/queue";
        const url = "/content?workspace=" + w + "&project=" + p;
        expect((await request.get(queue)).status()).toBe(401);
        const response = await page.request.get(queue);
        await expect(response).toBeOK();
        const { items, automation } = await response.json();
        expect(automation).toBe("active");
        expect(items).toHaveLength(2);
        const [item, google] = items;
        expect(item).toMatchObject({
          title: "Product photo editor",
          priority: 1,
          state: "selected",
        });
        expect(google).toMatchObject({
          title: "Photo restoration",
          priority: 2,
          state: "selected",
        });
        const saved = queue + "/" + item.id;
        const brief = await (await page.request.get(saved)).json();
        expect(brief.policy).toMatchObject({
          repository: "dawn/site",
          permission: "briefs_only",
        });
        expect(brief.topic.questions).toHaveLength(2);
        expect(brief.estimatedCostMicros).toBe(0);
        expect((await page.request.get(saved.replace(p, other))).status()).toBe(
          404,
        );
        const standalone = await (
          await page.request.get(queue + "/" + google.id)
        ).json();
        expect(standalone.topic.questions).toHaveLength(0);
        expect(standalone.topic.search).toMatchObject([
          { query: "photo restoration", impressions: 44 },
        ]);

        await page.goto(url);
        await page.getByRole("button", { name: "View analysis" }).click();
        const repository = page.getByRole("dialog", {
          name: "Repository analysis",
        });
        await verifyDrawer(page, repository);
        await expect(
          repository.getByRole("link", { name: "dawn/site" }),
        ).toHaveAttribute("href", /^https:\/\/github\.com\/dawn\/site\/tree\//);
        await page.keyboard.press("Escape");
        await expect(repository).toBeHidden();
        await page.goto(url + "&view=opportunities");
        await page.getByRole("link", { name: "Queue", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Content queue" }),
        ).toBeVisible();
        const rows = page
          .getByRole("list", { name: "Content briefs" })
          .getByRole("listitem");
        await expect(rows.first()).toContainText(item.title);
        const open = page.getByRole("button", {
          name: "Open brief for " + item.title,
        });
        await open.click();
        await expect(page).toHaveURL(new RegExp("brief=" + item.id));
        const dialog = page.getByRole("dialog", { name: item.title });
        await expect(
          dialog.getByText(brief.measurement, { exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByText(brief.outline[0], { exact: true }),
        ).toBeVisible();
        await verifyDrawer(page, dialog);
        const close = dialog.getByRole("button", { name: "Close" });
        await close.click();
        await expect(dialog).toBeHidden();
        await expect(open).toBeFocused();
        await open.click();
        await dialog.getByRole("link", { name: "Tracked action" }).click();
        const card = page.locator("#action-" + item.actionId);
        await expect(
          card.getByRole("heading", { name: item.title }),
        ).toBeInViewport();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await card.getByRole("link", { name: "View brief" }).click();
        await expect(dialog).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await expect(
          dialog.getByText(brief.measurement, { exact: true }),
        ).toBeVisible();
        await expect(dialog).toHaveCSS("width", "390px");
        const evidenceTab = dialog.getByRole("tab", { name: "Evidence" });
        await evidenceTab.click();
        const evidence = dialog.getByRole("tabpanel", { name: "Evidence" });
        for (const q of brief.topic.questions)
          await expect(
            evidence.getByText(q.text, { exact: true }),
          ).toBeVisible();
        await expect(
          dialog.getByText(brief.topic.pages[0].evidence, { exact: true }),
        ).toBeVisible();
        const demand = dialog.getByText(
          "1,300 monthly searches · Difficulty 8",
        );
        await demand.scrollIntoViewIfNeeded();
        await expect(demand).toBeInViewport();
        await expect(close).toBeInViewport();
        await expect(evidenceTab).toBeInViewport();
        await dialog.getByRole("tab", { name: "Brief" }).click();
        await expect(evidence).toBeHidden();
        await evidenceTab.click();
        await expect(demand).toBeInViewport();
        await fitsPhone(page);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(page).not.toHaveURL(/brief=/);
        await fitsPhone(page);

        await page
          .getByRole("button", { name: "Move down " + item.title })
          .click();
        await expect(rows.first()).toContainText(google.title);
        await page.reload();
        await expect(rows.first()).toContainText(google.title);
        const first = rows.filter({ hasText: item.title });
        await first.getByRole("button", { name: "Pause", exact: true }).click();
        await first
          .getByRole("button", { name: "Resume", exact: true })
          .click();
        await expect(
          first.getByRole("button", { name: "Pause", exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Dismiss " + google.title })
          .click();
        await page
          .getByRole("button", { name: "Dismiss brief", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "Dismiss " + google.title }),
        ).toHaveCount(0);
        await page
          .getByRole("button", { name: "Turn off automation", exact: true })
          .click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Turn off automation", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "Enable automation", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Pause", exact: true }),
        ).toHaveCount(0);
        await open.click();
        await expect(
          dialog.getByText(brief.measurement, { exact: true }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await verifyBriefExport(page, w, p, item.id, brief);
        await page
          .getByRole("button", { name: "Enable automation", exact: true })
          .click();
        await expect(
          page.getByRole("button", {
            name: "Turn off automation",
            exact: true,
          }),
        ).toBeVisible();
        expect(await (await page.request.get(saved)).json()).toEqual(brief);
        await page.goto(url.replace(p, other) + "&view=queue");
        await expect(
          page.getByRole("link", { name: "Content setup", exact: true }),
        ).toBeVisible();
        await expect(open).toHaveCount(0);
      });
    } finally {
      await stop();
    }
  });
});
