import { expect, test } from "bun:test";
import type { ArticleDetail, ArticleVisual } from "@repo/contracts";
import { analyzeImplementation } from "../src/native";
import { customMapping } from "../src/native/write-custom";
import { nativeSlug, writeNative, NativeWriteError } from "../src/native/write";

const stamp = "2026-03-01T09:00:00.000Z";
const heading = "Une promenade";
const slug = "plage";
const title = "La plage";
const site = "https://rando.example.org";
const articleRoute = "/journal/" + slug;
function article(route: string): ArticleDetail {
  return {
    id: crypto.randomUUID(),
    ideaId: crypto.randomUUID(),
    keyword: "sable",
    title,
    target: null,
    status: "completed",
    stage: "verify",
    review: "approved",
    revision: 1,
    step: "Approved",
    reason: null,
    mode: "immediate",
    createdAt: stamp,
    updatedAt: stamp,
    nextAt: null,
    facts: 0,
    sources: 0,
    taskId: null,
    costMicros: 0,
    receipts: [],
    unread: [],
    evidence: null,
    preview: {
      published: stamp,
      modified: stamp,
      url: site + route,
      excerpt: "Au bord",
      author: { name: "Zoë" },
      words: 45,
      minutes: 1,
      schema: {},
    },
    plan: {
      mode: "new",
      targetUrl: null,
      title,
      slug,
      description: "Au bord",
      introduction: "Marcher près de l'eau.",
      reader: "Randonneurs",
      angle: "La côte",
      intent: [],
      gain: { type: "decision_rule", where: heading, backedBy: [] },
      archetype: "tutorial",
      sections: [],
      faq: [],
      targetWords: 900,
      layout: { summary: false, table: false, faq: false },
      reviews: [],
    },
    draft: {
      markdown:
        "# " +
        title +
        "\n\nMarcher près de l'eau.\n\n## " +
        heading +
        "\n\n[Parcours](https://www.rando.example.org/plan?q=1#top) · [Météo](https://meteo.example.org/f)\n\n## Questions\n\n### Où ?\n\nÀ la plage.",
      faqHeading: "Questions",
      faq: [{ question: "Où ?", answer: "À la plage." }],
      figures: [],
      cover: null,
      citations: [],
      warnings: [],
    },
  };
}

function input(
  data: Record<string, string>,
  routes: string[],
  route: string,
  root: string,
) {
  const files = new Map(Object.entries(data));
  const native = analyzeImplementation({
    root,
    paths: [...files.keys()],
    files,
    routes,
  });
  return { native, files, route, article: article(route) };
}
const cover: ArticleVisual = {
  heading: null,
  kind: "cover",
  svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="50" height="50"/></svg>',
  alt: "Plage de sable",
  caption: "Sable fin",
  factIds: [],
  hue: "#afe",
};
const front =
  "---\ntitle: Avant\npubDatetime: 2025-10-01T00:00:00Z\nlastmod: '2025-10-02'\nmeta_description: Ancien\nlang: fr\ncategory: Randonnée\nlayout: article\nauthor: Pierre\ncover: ../images/old.png\ntags: [sea]\ndraft: true\n---\n\nLe texte.";
test("native MDX preserves dates, metadata, language, author, typed images, FAQ, domain links and app boundaries across two writes", () => {
  const root = "apps/site";
  const path = root + "/content/journal/";
  const source = {
    [path + "2025-10-01-foret.mdx"]: front.replaceAll("\n", "\r\n"),
    "apps/docs/content/journal/post.md": "# Unrelated",
  };
  const ctx = input(source, ["/journal/foret"], articleRoute, root);
  ctx.article.draft!.cover = cover;
  ctx.article.draft!.figures = [
    {
      ...cover,
      kind: "diagram",
      svg: cover.svg.replace("50", "20"),
      heading,
      alt: "Une carte",
    },
  ];
  const files = writeNative(ctx);
  expect(files.size).toBe(3);
  const filename = path + "2026-03-01-plage.mdx";
  const md = files.get(filename)!;
  expect(md).toContain("pubDatetime: 2026-03-01T09:00:00Z\r\n");
  expect(md).toContain("lastmod: '2026-03-01'");
  expect(md).toContain("meta_description: Au bord");
  expect(md).toContain("author: Zoë");
  expect(md).toContain("category: Randonnée");
  expect(md).toContain("lang: fr");
  expect(md).toContain("layout: article");
  expect(md).toContain("draft: false");
  expect(md).not.toContain("# " + title);
  expect(md).toContain("![Une carte](../images/plage-");
  expect(md).toContain("[Parcours](/plan?q=1#top)");
  expect(md).toContain("https://meteo.example.org/f");
  expect(md.match(/### Où/g)).toHaveLength(1);
  for (const key of files.keys())
    expect(key.startsWith(root + "/content/")).toBe(true);
  const next = input(
    { ...source, ...Object.fromEntries(files) },
    ["/journal/foret", articleRoute],
    "/journal/vent",
    root,
  );
  next.article.plan!.slug = "vent";
  next.article.draft!.cover = cover;
  const second = writeNative(next).get(path + "2026-03-01-vent.mdx")!;
  expect(second).toContain("layout: article");
  expect(second).toContain("../images/vent-");
  expect(next.files.get(filename)).toBe(md);
});

test("folder index conventions preserve the served slug, existing filename and original publication date on edit", () => {
  const file = "content/journal/2025-01-01-forest/index.md";
  const data = {
    [file]: front
      .replace("title: Avant", "title: Avant\nslug: foret")
      .replace("Le texte.", "# Avant\n\nLe texte."),
  };
  const ctx = input(data, ["/journal/foret"], articleRoute, "");
  expect(ctx.native.articles.pattern).toBe("/journal/{slug}");
  ctx.article.draft!.cover = cover;
  const files = writeNative(ctx);
  const result = files.get("content/journal/2026-03-01-plage/index.md")!;
  expect(result).toContain("slug: plage");
  expect(result).toContain("# La plage");
  const edit = input(data, ["/journal/foret"], "/journal/foret", "");
  edit.article.target = site + edit.route;
  edit.article.plan!.mode = "edit";
  edit.article.plan!.targetUrl = edit.article.target;
  const revision = writeNative(edit).get(file)!;
  expect(revision).toContain("slug: foret");
  expect(revision).toContain("pubDatetime: 2025-10-01T00:00:00Z");
  expect(revision).toContain("lastmod: '2026-03-01'");
});

const rows = ["pierre", "oiseau", "mer"].map((slug, i) => ({
  slug,
  title: ["Les pierres", "Les oiseaux", "Les marées"][i]!,
  body: "Le texte " + slug,
  date: "2025-0" + (3 - i) + "-01",
  meta: { description: "Un parcours à pieds", robots: "index" },
  category: "promenade",
}));
const routes = rows.map((p) => "/journal/" + p.slug);
function simple() {
  return rows.map(({ slug, title, body, date, category }) => ({
    slug,
    title,
    body,
    date,
    category,
  }));
}

test("typed collection preserves every original character and inserts exactly one slug and companion map value", async () => {
  const path = "src/posts.ts";
  const registry = "src/navigation.ts";
  const data = rows.map((row) => ({
    ...row,
    meta: { description: row.meta.description },
  }));
  const intro =
    "export type Story = { slug: string; title: string; meta: {description: string}; category: 'promenade'; date: string; body: string };\r\nexport const catalogue: { posts: Story[] } = {posts:[\r\n  ";
  const originals = data.map((row) => JSON.stringify(row));
  const tail =
    ",\r\n]} as const;\r\nexport const names = catalogue.posts.map(p=>p.title);\r\n";
  const module = intro + originals.join(",\r\n  ") + tail;
  const menu = Object.fromEntries(
    data.map((r) => [r.slug, { title: r.title, href: "/journal/" + r.slug }]),
  );
  const ctx = input(
    {
      [path]: module,
      [registry]: "export const menu=" + JSON.stringify(menu) + " as const;",
      "src/private/blog.ts": "export const other=" + JSON.stringify(menu),
    },
    routes,
    articleRoute,
    "",
  );
  expect(ctx.native.articles.store?.format).toBe("code");
  const changes = writeNative(ctx);
  expect([...changes.keys()]).toEqual([path, registry]);
  const code = changes.get(path)!;
  expect(code.startsWith(intro)).toBe(true);
  expect(code.endsWith(originals.join(",\r\n  ") + tail)).toBe(true);
  const compile = (s: string) =>
    new Bun.Transpiler({ loader: "ts" }).transformSync(s);
  const { catalogue, names } = await import(
    "data:text/javascript;base64," +
      Buffer.from(compile(code)).toString("base64")
  );
  expect(catalogue.posts.slice(1)).toEqual(data);
  expect(catalogue.posts[0]).toMatchObject({
    slug,
    title,
    category: "promenade",
    meta: { description: "Au bord" },
  });
  expect(catalogue.posts[0].body).toContain("[Parcours](/plan?q=1#top)");
  expect(names[0]).toEqual(title);
  const added = await import(
    "data:text/javascript;base64," +
      Buffer.from(compile(changes.get(registry)!)).toString("base64")
  );
  expect(added.menu).toEqual({
    ...menu,
    [slug]: { title, href: articleRoute },
  });
});

test("nested JSON and per-file entries preserve native sort order, HTML, route suffixes and separate FAQ fields", () => {
  const posts = simple()
    .reverse()
    .map((p) => ({
      ...p,
      body: "<p>" + p.body + "</p>",
      faq: [{ question: "Qui ?", answer: "La personne." }],
    }));
  const ordered = "src/articles.json";
  const ctx = input(
    { [ordered]: JSON.stringify({ sections: { posts }, unchanged: ["skip"] }) },
    routes.map((p) => p + ".html"),
    "/journal/piste.html",
    "",
  );
  ctx.article.plan!.slug = "piste";
  const updated = JSON.parse(writeNative(ctx).get(ordered)!);
  expect(updated.unchanged).toEqual(["skip"]);
  expect(updated.sections.posts.slice(0, 3)).toEqual(posts);
  const added = updated.sections.posts[3];
  expect(added.faq).toEqual(ctx.article.draft!.faq);
  expect(added.body).not.toContain("### Où");
  expect(added.body).toContain('<a href="/plan?q=1#top">Parcours</a>');
  const each = Object.fromEntries(
    simple().map((r) => [
      "posts/" + r.slug + ".json",
      JSON.stringify(r, null, "\t") + "\n",
    ]),
  );
  const files = writeNative(input(each, routes, articleRoute, ""));
  expect([...files.keys()]).toEqual(["posts/plage.json"]);
  const entry = files.get("posts/plage.json")!;
  expect(entry.startsWith('{\n\t"slug"')).toBe(true);
  expect(JSON.parse(entry)).toMatchObject({
    slug,
    title,
    date: stamp.slice(0, 10),
  });
});

test("a structured update touches only the exact target and preserves original publication date", () => {
  const path = "posts.json";
  const existing = simple();
  const ctx = input(
    { [path]: JSON.stringify(existing) },
    routes,
    routes[1]!,
    "",
  );
  ctx.article.target = site + ctx.route;
  ctx.article.plan!.mode = "edit";
  ctx.article.plan!.targetUrl = ctx.article.target;
  const updated = JSON.parse(writeNative(ctx).get(path)!);
  expect(updated).toHaveLength(3);
  expect(updated[0]).toEqual(existing[0]);
  expect(updated[2]).toEqual(existing[2]);
  expect(updated[1]).toMatchObject({
    slug: existing[1]!.slug,
    title,
    date: existing[1]!.date,
  });
  expect(() => writeNative({ ...ctx, route: routes[2]! })).toThrow(
    NativeWriteError,
  );
});

test("native writes reject collisions, stale targets, unsafe content, out-of-project paths and unknown field conventions", () => {
  const ctx = input(
    { "src/posts.json": JSON.stringify(simple()) },
    routes,
    articleRoute,
    "",
  );
  ctx.article.plan!.slug = rows[0]!.slug;
  expect(() => writeNative({ ...ctx, route: routes[0]! })).toThrow(
    NativeWriteError,
  );
  ctx.article.plan!.slug = slug;
  for (const text of [
    "{run()}",
    "export default code()",
    "[click](javascript:evil)",
    "[click](java&#115;cript:alert)",
    "[click](javascript&colon;alert)",
    "<script>evil</script>",
  ]) {
    const draft = { ...ctx.article.draft!, markdown: text };
    expect(() =>
      writeNative({ ...ctx, article: { ...ctx.article, draft } }),
    ).toThrow(NativeWriteError);
  }
  expect(() =>
    writeNative({ ...ctx, article: { ...ctx.article, review: "blocked" } }),
  ).toThrow(NativeWriteError);
  expect(() => writeNative({ ...ctx, route: "/journal/../plage" })).toThrow(
    NativeWriteError,
  );
  expect(() =>
    writeNative({
      ...ctx,
      article: {
        ...ctx.article,
        draft: {
          ...ctx.article.draft!,
          cover: { ...cover, svg: "<svg><script>alert(1)</script></svg>" },
        },
      },
    }),
  ).toThrow(NativeWriteError);
  expect(
    writeNative(
      input({ "posts.json": JSON.stringify(rows) }, routes, articleRoute, ""),
    ).size,
  ).toBe(0);
  ctx.article.plan!.title =
    "A title much longer than any of the existing articles can hold";
  expect(writeNative(ctx).size).toBe(0);
});

test("slug prefixes and suffixes follow the existing structured store and remain stable on replay", () => {
  const entries = simple().map((r) => ({ ...r, slug: "fr-" + r.slug + "-eu" }));
  const ctx = input(
    { "src/posts.json": JSON.stringify(entries) },
    entries.map((r) => "/journal/" + r.slug),
    "/journal/fr-plage-eu",
    "",
  );
  const normalized = nativeSlug(ctx.native, ctx.files, slug);
  expect(normalized).toBe("fr-plage-eu");
  expect(nativeSlug(ctx.native, ctx.files, normalized)).toBe(normalized);
  expect(JSON.parse(writeNative(ctx).get("src/posts.json")!)[0].slug).toBe(
    normalized,
  );
});

test("structured blocks preserve the existing paragraph and heading types, order and FAQ", () => {
  const path = "src/posts.json";
  const data = simple().map(({ body, ...entry }) => ({
    ...entry,
    blocks: [
      { type: "heading", level: 2, text: entry.title },
      { type: "paragraph", text: body },
    ],
  }));
  const ctx = input({ [path]: JSON.stringify(data) }, routes, articleRoute, "");
  const updated = JSON.parse(writeNative(ctx).get(path)!);
  expect(updated.slice(1)).toEqual(data);
  expect(updated[0].blocks).toContainEqual({
    type: "heading",
    level: 2,
    text: heading,
  });
  expect(updated[0].blocks).toContainEqual({
    type: "heading",
    level: 3,
    text: "Où ?",
  });
  expect(updated[0].blocks.at(-1)).toEqual({
    type: "paragraph",
    text: "À la plage.",
  });
});

test("custom store mapping sends only field types and combines local article assets and data without exposing sibling content", () => {
  const path = "src/posts.json";
  const data = simple().map(({ slug, title, date }) => ({
    slug,
    title,
    storyMarkdown:
      "## Passage " + slug + "\n\nNe jamais transférer ce paragraphe.",
    heroPath: "/images/" + slug + ".svg",
    search: { summary: "Résumé " + slug, publication: date, kind: "article" },
    questions: [
      { question: "Que visiter ?", answer: "La commune de " + slug + "." },
    ],
  }));
  const ctx = input({ [path]: JSON.stringify(data) }, routes, articleRoute, "");
  ctx.article.draft!.cover = cover;
  expect(writeNative(ctx).size).toBe(0);
  const mapping = customMapping(ctx);
  const payload = JSON.stringify(mapping.task(""));
  expect(payload).not.toContain("Ne jamais transférer");
  expect(payload).not.toContain(ctx.article.plan!.title);
  expect(payload).not.toContain("commune");
  expect(payload).not.toContain(cover.svg);
  const entry = {
    slug: "$slug",
    title: "$title",
    storyMarkdown: "$markdown",
    heroPath: "$cover",
    search: {
      summary: "$description",
      publication: "$date",
      kind: "$constant",
    },
    questions: "$faq",
  };
  const changes = mapping.apply(JSON.stringify({ entry }));
  expect(changes.size).toBe(2);
  const result = JSON.parse(changes.get(path)!);
  expect(result.slice(0, 3)).toEqual(data);
  expect(result[3]).toMatchObject({
    slug,
    title,
    questions: ctx.article.draft!.faq,
    search: {
      summary: "Au bord",
      publication: stamp.slice(0, 10),
      kind: "article",
    },
  });
  expect(changes.get("public" + result[3].heroPath)).toBe(cover.svg);
  expect(result[3].storyMarkdown).toContain(heading);
  expect(result[3].storyMarkdown).not.toContain("### Où");
  expect(result[3].storyMarkdown).not.toContain(".svg");
  for (const patch of [
    { slug: "$title" },
    { title: "$description" },
    { storyMarkdown: "<script>replace()</script>" },
    { storyMarkdown: "$description" },
    { storyMarkdown: "$paragraphs" },
    { storyMarkdown: "$current" },
    { admin: "$constant" },
    { search: { ...entry.search, publication: "$title" } },
    { search: { ...entry.search, kind: undefined } },
    { questions: "$markdown" },
  ])
    expect(() =>
      mapping.apply(
        JSON.stringify({ entry: { ...entry, ...patch }, ignored: "$markdown" }),
      ),
    ).toThrow();
  const sensitive = data.map((p) => ({ ...p, accessToken: "not-public" }));
  expect(() =>
    customMapping(
      input({ [path]: JSON.stringify(sensitive) }, routes, articleRoute, ""),
    ),
  ).toThrow(NativeWriteError);
});

test("block stores reject a copied heading or unique paragraph, while preserving shared text", () => {
  const path = "src/posts.json";
  const data = simple().map(({ title, ...entry }) => ({
    slug: entry.slug,
    title,
    blocks: [
      { type: "heading", level: 2, text: title },
      { type: "paragraph", text: entry.body },
    ],
  }));
  const ctx = () =>
    input({ [path]: JSON.stringify(data) }, routes, articleRoute, "");
  data[0]!.blocks[0]!.text = heading;
  expect(() => writeNative(ctx())).toThrow(/heading/);
  data[0]!.blocks[0]!.text = data[0]!.title;
  data[0]!.blocks[1]!.text = "Marcher près de l'eau.";
  expect(() => writeNative(ctx())).toThrow(/passage/);
  data[1]!.blocks[1]!.text = data[0]!.blocks[1]!.text;
  expect(writeNative(ctx()).size).toBe(1);
});

test("affixes are inferred from the complete collection, including slugs outside the route sample", () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({
    slug: i < 9 ? "fr-hike-" + i : "coast",
    title: "Example " + i,
    body: "...",
  }));
  const ctx = input(
    { "src/posts.json": JSON.stringify(entries) },
    entries.map((p) => "/journal/" + p.slug),
    articleRoute,
    "",
  );
  expect(ctx.native.articleRoutes.length).toBe(8);
  expect(nativeSlug(ctx.native, ctx.files, slug)).toBe(slug);
});

test("normalize separated list markers and empty citation punctuation without modifying literal code", () => {
  const ctx = input(
    { "content/journal/foret.md": front },
    ["/journal/foret"],
    articleRoute,
    "",
  );
  ctx.article.draft!.cover = cover;
  ctx.article.draft!.markdown =
    "## Étapes\n\n1. \n**Un** (, ).\n\n2. \n**Deux**.\n\n`Code (, ).`\n\n```text\n1. \nExemple (, ).\n```";
  const md = [...writeNative(ctx).values()].find((v) => v.includes("Étapes"))!;
  expect(md).toContain("1. **Un**.\n\n2. **Deux**.");
  expect(md).toContain("`Code (, ).`");
  expect(md).toContain("```text\n1. \nExemple (, ).\n```");
});
