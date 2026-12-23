import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { KeywordCountry } from "@repo/contracts";
import {
  authSchema,
  googleService,
  libraryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { keywordSeeds } from "../src/keyword-seeds";
import { tenant } from "../src/tenant";

test("research uses current owned pages, approved questions, confirmed rivals and relevant local queries", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Keyword tests require local PostgreSQL");
  }
  const api = openDatabase(config);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const id = randomUUID();
  const user = {
    id,
    email: id + "@example.org",
    name: "Owner",
    emailVerified: true,
    createdAt: new Date(),
  };
  const url = "https://studio.invalid/";
  try {
    await api.db.insert(authSchema.user).values(user);
    const workspace = workspaceService(api, user);
    const { id: w } = await workspace.createWorkspace("Research");
    const { id: p } = await workspace.createProject(w, "Studio");
    const { id: other } = await workspace.createProject(w, "Other");
    const discover = (country: KeywordCountry, projectId: string) =>
      tenant(api, user).scoped(w, projectId, "read", (tx) =>
        keywordSeeds(tx, { workspaceId: w, projectId, country }),
      );
    const site = siteService(api, user, w, p);
    await site.add({ url });
    await site.save({
      company: "Studio",
      market: "India",
      language: "en",
      timeZone: "Asia/Kolkata",
      reviewed: true,
      products: ["Studio AI Photo Editor"],
      description: "Studio is an AI photo editor for product photos.",
      exclusions: ["/private"],
      subdomains: [],
    });
    const library = libraryService(api, user, w, p);
    const { id: buyerId } = await library.saveLabel("buyers", null, {
      name: "Sellers",
      evidence: "Interviews",
    });
    const { id: topicId } = await library.saveLabel("topics", null, {
      name: "Product photo editing",
      evidence: "Customer questions",
    });
    const { products } = await library.get();
    const questions = await library.importQuestions(
      [
        "Which tools can remove a product photo background?",
        "What works for creating product listing images?",
        "Which tools can make product photography look consistent?",
        "How can I turn a plain product shot into a realistic photo?",
      ].map((text) => ({
        text,
        productId: products[0]!.id,
        buyerId,
        topicId,
        language: "en",
        market: "India",
        journey: "decision",
        intent: "Buy",
        constraints: "",
        targetUrl: url,
        source: "manual",
        track: "monitoring",
        evidence: "Support",
      })),
    );
    expect(questions.imported).toBe(4);
    const items = (await library.get()).prompts.map(({ id, revision }) => ({
      id,
      revision,
    }));
    const rival = {
      name: "Orbit",
      confirmed: true,
      domains: ["www.orbit.invalid"],
      exclusions: [],
      aliases: [],
      evidence: "Support",
    };
    await library.saveRival(null, rival);
    await library.saveRival(null, {
      ...rival,
      name: "Draft",
      domains: ["draft.invalid"],
      confirmed: false,
    });
    const before = await discover("IN", p);
    expect(
      before.seeds.every((s) => !s.track && s.source !== "Buyer question"),
    ).toBe(true);
    expect(before.competitors).toEqual(["orbit.invalid"]);
    expect(before.seeds.map((s) => s.keyword)).toContain("orbit alternatives");
    await library.review({ items, status: "approved" });
    const scan = randomUUID();
    await owner`insert into tasks(id,workspace_id,project_id,requester_id,request_key,kind,period,status,result,finished_at)
      values (${scan},${w},${p},${id},${randomUUID()},'site_crawl','all','completed','{}',now())`;
    await owner`insert into site_crawls(workspace_id,project_id,task_id,checkpoint)
      values (${w},${p},${scan},'{"url":"https://studio.invalid/","exclusions":["/private"]}')`;
    await owner`insert into site_content_versions(workspace_id,project_id,url,version,data)
      values (${w},${p},${url},1,'{"purpose":"home","title":"AI Photo Editor for Products, Portraits & Old Photos | Studio"}')`;
    await owner`insert into site_crawl_pages(workspace_id,project_id,task_id,url,version)
      values (${w},${p},${scan},${url},1)`;
    const refresh = randomUUID();
    await owner`insert into tasks(id,workspace_id,project_id,requester_id,request_key,kind,period)
      values (${refresh},${w},${p},${id},${randomUUID()},'site_crawl','all')`;
    await owner`insert into site_crawls(workspace_id,project_id,task_id,checkpoint)
      values (${w},${p},${refresh},'{"url":"https://studio.invalid/","exclusions":["/private"]}')`;
    const duringRefresh = await discover("IN", p);
    expect(duringRefresh.seeds[0]).toEqual({
      keyword: "ai photo editor",
      source: "Website",
      track: true,
    });
    expect(duringRefresh.seeds.map((s) => s.keyword)).toEqual(
      expect.arrayContaining([
        "product photo background",
        "product listing images",
        "product photography",
        "product shot",
      ]),
    );
    const google = googleService(
      api,
      user,
      w,
      p,
      randomBytes(32).toString("base64"),
    );
    const grant = await google.connect(
      {
        subject: randomUUID(),
        email: user.email,
        services: ["search"],
        scopes: ["webmasters.readonly"],
        accessToken: randomUUID(),
        refreshToken: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
      ["search"],
    );
    const link = await google.link(grant, {
      service: "search",
      id: "sc-domain:studio.invalid",
      name: "Studio",
      siteUrl: url,
      timeZone: "America/Los_Angeles",
      streamId: null,
    });
    await owner`update property_links set date_from=current_date-27,date_to=current_date where id=${link}`;
    for (const [key, source, country] of [
      ["photo restoration", url, "ind"],
      ["product photography", url, "usa"],
      ["photo background", "https://clerk.studio.invalid/", "ind"],
      ["photo effects", url + "private", "ind"],
      ["unrelated payment gateway", url, "ind"],
      ["site:editor %", url, "ind"],
      ["AI-photo Editor", url, "ind"],
      ["AI photo editors", url, "ind"],
    ] as const) {
      await owner`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions)
        values (${w},${p},${link},current_date,'pairs',${key},${source},${country},'DESKTOP',${randomUUID()},true,1,${key === "AI photo editors" ? 30 : 20})`;
    }
    const result = await discover("IN", p);
    expect(result.seeds.filter((s) => s.track).map((s) => s.keyword)).toEqual([
      "ai photo editors",
      "photo restoration",
      "product photo editing",
    ]);
    expect(
      result.seeds.find((s) => s.keyword === "product photo editing")?.source,
    ).toBe("Buyer question");
    expect(
      result.seeds.filter((s) => s.keyword.startsWith("ai photo editor")),
    ).toHaveLength(1);
    const us = await discover("US", p);
    expect(us.seeds.filter((s) => s.track).map((s) => s.keyword)).toEqual([
      "product photography",
      "ai photo editor",
      "product photo editing",
    ]);
    expect(us.seeds[1]?.source).toBe("Website");
    expect(await discover("US", other)).toEqual({
      language: "en",
      domain: null,
      competitors: [],
      seeds: [],
    });
    await library.review({ items, status: "paused" });
    await google.invalidate(grant);
    const after = await discover("IN", p);
    expect(after.seeds.map((s) => s.source)).not.toContain("Buyer question");
    expect(after.seeds.map((s) => s.source)).not.toContain("Search Console");
  } finally {
    await owner`delete from "user" where id=${id}`;
    await Promise.all([owner.close(), api.close()]);
  }
}, 30000);
