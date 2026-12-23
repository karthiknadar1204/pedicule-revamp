import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { type KeywordCountry, opportunityReport } from "@repo/contracts";
import {
  authSchema,
  discoverOpportunities,
  googleService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";

test("opportunity discovery groups published query-page pairs by market and respects project and grant scope", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Opportunity tests require local PostgreSQL");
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
  const outsider = {
    ...user,
    id: randomUUID(),
    email: randomUUID() + "@example.org",
  };
  try {
    await api.db.insert(authSchema.user).values([user, outsider]);
    const workspace = workspaceService(api, user);
    const { id: w } = await workspace.createWorkspace("Research");
    const { id: p } = await workspace.createProject(w, "Studio");
    const { id: other } = await workspace.createProject(w, "Other");

    const read = async (projectId: string, country: KeywordCountry) =>
      opportunityReport.parse(
        await discoverOpportunities(api, user, {
          workspaceId: w,
          projectId,
          country,
        }),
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
    const query = "photo restoration";
    for (const [
      key,
      source,
      country,
      age,
      published,
      impressions,
      position,
    ] of [
      [query, url + "restore?ref=1", "usa", 0, true, 10, 4],
      [query, url + "restore#intro", "usa", 27, true, 30, 8],
      [query, url + "photos", "ind", 0, true, 21, 3],
      [query, url + "photos", "usa", 28, true, 100, 1],
      [query, url + "archive", "usa", 36, true, 100, 1],
      [query, url + "photos", "usa", 1, false, 100, 1],
      [
        "photo background",
        "https://clerk.studio.invalid/",
        "usa",
        1,
        true,
        100,
        1,
      ],
      ["photo effects", url + "private/x", "usa", 1, true, 100, 1],
    ] as const) {
      await owner`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions,position)
        values (${w},${p},${link},current_date-${age}::int,'pairs',${key},${source},${country},'DESKTOP',${randomUUID()},${published},1,${impressions},${position})`;
    }
    const us = await read(p, "US");
    expect(us.domain).toBe("studio.invalid");
    expect(us.searchThrough).toBeTruthy();
    expect(us.topics.flatMap((t) => t.search)).toEqual([
      {
        query,
        page: url + "restore",
        days: 2,
        complete: false,
        clicks: 2,
        impressions: 40,
        position: 7,
      },
    ]);
    expect(us.topics.flatMap((t) => t.keywords)).toContainEqual(
      expect.objectContaining({
        keyword: query,
        volume: null,
        difficulty: null,
      }),
    );
    expect((await read(p, "IN")).topics.flatMap((t) => t.search)).toEqual([
      {
        query,
        page: url + "photos",
        days: 1,
        complete: false,
        clicks: 1,
        impressions: 21,
        position: 3,
      },
    ]);
    expect(await read(p, "US")).toEqual(us);
    expect(
      await owner`select id from keyword_runs where project_id=${p}`,
    ).toHaveLength(0);
    expect(await read(other, "US")).toMatchObject({
      domain: null,
      searchThrough: null,
      topics: [],
    });
    await expect(
      discoverOpportunities(api, outsider, {
        workspaceId: w,
        projectId: p,
        country: "US",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await owner`update property_links set date_from=current_date-63,date_to=current_date-36 where id=${link}`;
    expect(await read(p, "US")).toMatchObject({
      searchThrough: null,
      topics: [],
    });
    await owner`update property_links set date_from=current_date-27,date_to=current_date where id=${link}`;
    await google.invalidate(grant);
    expect(await read(p, "US")).toMatchObject({
      searchThrough: null,
      topics: [],
    });
  } finally {
    await owner`delete from "user" where id in (${id}, ${outsider.id})`;
    await Promise.all([owner.close(), api.close()]);
  }
}, 30000);
