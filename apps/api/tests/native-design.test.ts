import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  analyzeRepository,
  articleRevision,
  contentBrief,
} from "@repo/contracts";
import { validateSourceChanges } from "@repo/github";
import { applyPlan, type Reader } from "../src/publication/design";

type Files = Record<string, string>;
type Plan = Parameters<typeof applyPlan>[3];
const listing = "app/field-notes/page.tsx";
const store = "lib/field-notes.ts";
const slug = "choosing-the-best-direction-for-natural-light";
const first = "Position your subject near a window in soft daylight.";
const fixture = {
  "app/page.tsx":
    'import { copy } from "@/lib/public-content"; export default function Home(){return <h1>{copy}</h1>}',
  "lib/public-content.ts": 'export const copy = "' + first + '";',
  "app/layout.tsx":
    'export const metadata={metadataBase:new URL("https://studio.example")};',
  "components/header.tsx":
    "export function Header(){return <header>Photo studio</header>}",
  "app/globals.css": "body{color:var(--ink)}",
  "app/sitemap.ts":
    'export default function sitemap(){return [{url:"https://studio.example"}]}',
};
function repository(files: Files, run: (job: Reader, files: Files) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "pedicule-design-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "user.name=Integration",
        "-c",
        "user.email=tests@example.test",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );
  try {
    git("init", "-q", "-b", "main");
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git("add", "--all");
    git("commit", "-qm", "Initial site");
    const sha = git("rev-parse", "HEAD").trim();
    const paths = git("ls-tree", "-r", "--name-only", sha).trim().split("\n");
    const data = Object.fromEntries(
      paths.map((path) => [path, git("show", sha + ":" + path)]),
    );
    const report = analyzeRepository({
      paths,
      files: data,
      hostname: "studio.example",
      brand: "Studio",
      homepage: null,
      protectedBranch: false,
      truncated: false,
      deploymentUrls: ["https://studio.vercel.app"],
    });
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const policy = {
      grantId: id,
      authorizedBy: id,
      authorizedAt: now,
      repository: "owner/studio",
      repositoryId: 12,
      branch: "main",
      sha,
      permission: "briefs_only",
      version: 1,
    };
    const topic = {
      id,
      title: "Lighting",
      action: "create",
      reason: "Question",
      nextStep: "Write",
      questions: [],
      keywords: [],
      pages: [],
      sources: [],
      search: [],
      score: 80,
      factors: [],
    };
    const context = {
      country: "US",
      domain: "studio.example",
      rating: null,
      crawledAt: now,
      pages: 4,
      researchedAt: now,
      searchThrough: null,
      questionCount: 1,
      keywordCount: 1,
    };
    const brief = contentBrief.parse({
      id,
      workspaceId: id,
      projectId: id,
      country: "US",
      createdAt: now,
      from: "2026-01-01",
      to: "2026-02-01",
      timeZone: "UTC",
      policy,
      topic,
      context,
      audience: [],
      destination: null,
      outline: [],
      internalLinks: [],
      recentGuides: [],
      measurement: "",
      estimatedCostMicros: 0,
    });
    const copy =
      "Choose one location and hold your subject still while you move to the other side of the room. Compare the two images against each other. Look at the way the shadows change across the subject and decide which shape best describes what you want your viewer to see. Repeat this process when the weather changes or the light shifts.";
    const article = {
      slug,
      title: "Directing natural light",
      description: "Choose the best side of the room for your next portrait.",
      introduction: first,
      sections: ["Move first", "Compare results"].map((heading, i) => ({
        heading,
        paragraphs: [copy],
        factIds: [i + 1],
        linkIds: [],
      })),
    };
    const draft = articleRevision.parse({
      id,
      briefId: id,
      revision: 1,
      createdAt: now,
      method: "managed",
      article,
      plan: { intent: "", format: "", sections: [], contribution: "" },
      sources: [],
      links: [],
      checks: [],
      researchAt: now,
      receipt: null,
    });
    run(
      {
        brief,
        draft,
        site: "https://studio.example",
        repository: {
          sha,
          branch: "main",
          installationId: 1,
          repositoryId: 12,
          fullName: "owner/studio",
          report,
        },
      },
      data,
    );
    expect(git("status", "--porcelain")).toBe("");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
function proposal(job: Reader): Plan {
  const article = job.draft.article;
  const story = JSON.stringify({
    slug: article.slug,
    title: article.title,
    introduction: article.introduction,
    sections: article.sections.map(({ heading, paragraphs }) => ({
      heading,
      paragraphs,
    })),
  });
  return {
    reference: "/",
    index: "/field-notes",
    path: "/field-notes/" + slug,
    summary: "Use the header and the page layout.",
    design: ["components/header.tsx"],
    changes: [
      {
        phase: "setup",
        path: listing,
        find: "",
        replace:
          'import { Header } from "@/components/header"; import { notes } from "@/lib/field-notes"; export default function Index(){return <main><Header/>{notes.map(n=><a href={"/field-notes/"+n.slug} key={n.slug}>{n.title}</a>)}</main>}',
      },
      {
        phase: "setup",
        path: "app/field-notes/[slug]/page.tsx",
        find: "",
        replace:
          'import {Header} from "@/components/header"; import {notes} from "@/lib/field-notes"; export default function Article(){return <article><Header/>{notes.map(n=><h1 key={n.slug}>{n.title}</h1>)}</article>}',
      },
      {
        phase: "setup",
        path: store,
        find: "",
        replace:
          "export const notes: {slug:string; title:string; introduction:string; sections:unknown[]}[] = [];",
      },
      {
        phase: "content",
        path: store,
        find: "= [];",
        replace: "= [" + story + "];",
      },
    ],
  };
}

test("an empty public site gets distinct native setup and article changes while preserving natural language", () => {
  repository(fixture, (job, files) => {
    const plan = proposal(job);
    job.draft.review = {
      status: "ready",
      checkedAt: job.draft.createdAt,
      passes: [[]],
      canonical: new URL(plan.path, job.site).href,
    };
    expect(() =>
      applyPlan(job, Object.keys(files), files, {
        ...plan,
        path: "/other/" + slug,
      }),
    ).toThrow("INVALID_PATH");
    expect(() =>
      applyPlan(job, Object.keys(files), files, { ...plan, index: "/other" }),
    ).toThrow("INVALID_PATH");
    const proposalResult = applyPlan(job, Object.keys(files), files, plan);
    validateSourceChanges(job, files, proposalResult);
    expect(proposalResult.setup[listing]).toContain("@/components/header");
    expect(proposalResult.setup[store]).not.toContain(slug);
    expect(proposalResult.files[store]).toContain(slug);
    expect(proposalResult.expected).toContain(first);
    expect(proposalResult.expected).toContain(
      job.draft.article.sections[1]!.heading,
    );
    expect(() =>
      applyPlan(job, Object.keys(files), files, {
        ...plan,
        path: "/field-notes/other",
      }),
    ).toThrow("INVALID_PATH");
    expect(() =>
      applyPlan(job, Object.keys(files), files, { ...plan, index: "/admin" }),
    ).toThrow("INVALID_PATH");
    expect(() =>
      applyPlan(job, [...Object.keys(files), listing], files, plan),
    ).toThrow("MISSING_PASSAGE");
  });
});

test("an existing MDX collection receives the content alone, with static source and file boundaries enforced", () => {
  repository(
    { ...fixture, "content/guides/existing.mdx": "# Existing guide" },
    (job, files) => {
      expect(job.repository.report.status).toBe("ready");
      const paths = Object.keys(files);
      const base = proposal(job);
      expect(() => applyPlan(job, paths, files, base)).toThrow("UNSAFE_EDIT");
      const index = "/guides",
        path = index + "/" + slug;
      const filename = "content/guides/" + slug + ".mdx";
      const article = job.draft.article;
      const replace = [
        "# " + article.title,
        article.introduction,
        ...article.sections.flatMap((s) => [
          "## " + s.heading,
          ...s.paragraphs,
        ]),
      ].join("\n\n");
      const plan: Plan = {
        ...base,
        index,
        path,
        changes: [{ path: filename, find: "", replace, phase: "content" }],
      };
      const result = applyPlan(job, paths, files, plan);
      validateSourceChanges(job, files, result);
      expect(result.setup).toEqual({});
      expect(result.files).toEqual({ [filename]: replace });
      for (const invalid of [
        "app/globals.css",
        "lib/monitoring.ts",
        "app/api/route.ts",
        "components/ui/button.tsx",
        "../other/page.tsx",
        "package.json",
      ]) {
        expect(() =>
          validateSourceChanges(job, files, {
            ...result,
            files: { [invalid]: replace },
          }),
        ).toThrow("GITHUB_UNSAFE");
      }
      for (const source of [
        'import fs from "node:fs";',
        'export const use=()=>fetch("/")',
        "export const page=<script/>",
        "export const page=<button onClick={action}/>",
        'export const more=import("local")',
      ]) {
        expect(() =>
          validateSourceChanges(job, files, {
            ...result,
            files: { "app/guides/page.tsx": source },
          }),
        ).toThrow("GITHUB_UNSAFE");
      }
    },
  );
});

test("existing pages change only the unique quoted passage in public data", () => {
  repository(fixture, (job, files) => {
    job.brief.topic.action = "improve";
    job.brief.destination = job.site + "/";
    const now = new Date().toISOString();
    job.brief.research = {
      status: "ready",
      createdAt: now,
      expiresAt: now,
      sources: [],
      facts: [],
      issues: [],
      contribution: null,
      reasons: [],
      details: {
        search: "web",
        peopleAlsoAsk: [],
        relatedSearches: [],
        coverage: [],
        medianWords: null,
        gaps: [],
        pageText: first,
        reviews: [],
        plan: {
          title: "Portraits",
          description: "",
          slug,
          format: "",
          intent: "",
          reader: "",
          voice: "",
          contribution: "",
          evidence: [],
          targetWords: 100,
          passage: first,
          sections: [],
          faq: [],
        },
      },
    };
    const path = "lib/public-content.ts",
      replace = "Stand near a window and turn toward the light.";
    const change = { path, phase: "content" as const, find: first, replace };
    const plan: Plan = {
      ...proposal(job),
      path: "/",
      index: null,
      changes: [change],
    };
    const paths = Object.keys(files);
    expect(applyPlan(job, paths, files, plan).files).toEqual({
      [path]: files[path]!.replace(first, replace),
    });
    for (const invalid of [
      { path: "/%2e%2e/admin" },
      { reference: "/%61pi" },
      { index: "//remote" },
    ])
      expect(() =>
        applyPlan(job, paths, files, { ...plan, ...invalid }),
      ).toThrow("INVALID_PATH");
    for (const invalid of [
      { find: "near a window" },
      { replace: "<script/>" },
      { replace: "https://other.example" },
    ])
      expect(() =>
        applyPlan(job, paths, files, {
          ...plan,
          changes: [{ ...change, ...invalid }],
        }),
      ).toThrow("MISSING_PASSAGE");
    expect(() =>
      applyPlan(job, paths, { ...files, [path]: files[path] + first }, plan),
    ).toThrow("MISSING_PASSAGE");
  });
});
