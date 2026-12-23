import { expect, test } from "bun:test";
import {
  analyzeRepository,
  repositoryFiles,
  safeRepositoryPath,
} from "./repository";

const project = {
  hostname: "studio.example",
  brand: "Studio",
  homepage: null,
  protectedBranch: false,
  truncated: false,
  deploymentUrls: ["https://studio.vercel.app"],
};
const site = {
  "apps/web/app/layout.tsx":
    'export const metadata = {metadataBase: new URL("https://www.studio.example")}',
  "apps/web/package.json": JSON.stringify({
    scripts: { build: "next build", lint: "never-expose-source" },
    dependencies: { next: "16", tailwindcss: "4" },
  }),
  "apps/web/app/page.tsx": "export default function Studio(){}",
};

test("the website root wins over unrelated workspace packages; article collections are scoped to it", () => {
  const files = {
    ...site,
    "apps/other/index.html": "<title>Personal page</title>",
    "package.json": "{}",
  };
  const paths = [
    ...Object.keys(files),
    "bun.lock",
    "apps/web/public/images/sky.png",
    "apps/web/content/blog/summer.mdx",
    "apps/web/app/blog/[slug]/page.tsx",
    "apps/other/blog/article.md",
  ];
  const report = analyzeRepository({ ...project, paths, files });
  expect(report).toMatchObject({
    root: "apps/web",
    framework: "Next.js",
    layout: "Monorepo",
    deployment: "Vercel",
    status: "ready",
    format: "MDX",
    directory: "apps/web/content/blog",
    validation: ["build", "lint"],
    media: "apps/web/public/images",
    packageManager: "bun",
    styling: "Tailwind CSS",
    metadata: "Framework metadata",
  });
  expect(JSON.stringify(report)).not.toContain("never-expose-source");
});

test("the verified crawl can establish site identity across page routes without a hardcoded URL", () => {
  const files = {
    "app/layout.tsx": 'export const metadata = { title: "Studio" }',
    "app/faq/page.tsx": 'const title = "Frequently asked questions"',
    "app/research/studio-printing-guide/page.tsx":
      'const path = "/research/studio-printing-guide"',
  };
  const paths = Object.keys(files);
  const sitePages = [
    {
      url: "https://www.studio.example/faq",
      title: "Frequently asked questions — Studio",
      headings: [],
    },
    {
      url: "https://studio.example/research/studio-printing-guide",
      title: "Print options",
      headings: [],
    },
  ];
  const input = { ...project, paths, files, sitePages };
  expect(analyzeRepository(input).status).toEqual("blog_required");
  expect(
    analyzeRepository({ ...input, sitePages: sitePages.slice(0, 1) }).status,
  ).toEqual("unrelated");
  expect(
    analyzeRepository({ ...input, hostname: "other.example" }).status,
  ).toEqual("unrelated");
});

test("shared template routes and headings require a matching brand", () => {
  const files = {
    "app/layout.tsx": 'export const metadata = {title: "OtherStudio"}',
    "app/faq/page.tsx": "<h1>Frequently asked questions</h1>",
    "app/about/page.tsx": "<h1>About our company</h1>",
  };
  const paths = Object.keys(files);
  const sitePages = [
    {
      url: "https://studio.example/faq",
      title: null,
      headings: ["Frequently asked questions"],
    },
    {
      url: "https://studio.example/about",
      title: null,
      headings: ["About our company"],
    },
  ];
  const input = { ...project, paths, files, sitePages };
  expect(analyzeRepository(input).status).toBe("unrelated");
  expect(analyzeRepository({ ...input, brand: "" }).status).toBe("unrelated");
  expect(analyzeRepository({ ...input, brand: "OtherStudio" }).status).toBe(
    "blog_required",
  );
});

test("manual deployment, incomplete listings, route conflicts and protected branches stop unattended publication", () => {
  const paths = Object.keys(site);
  const input = { ...project, paths, files: site };
  expect(analyzeRepository(input).status).toEqual("blog_required");
  for (const extra of [
    { protectedBranch: true },
    { truncated: true },
    { deploymentUrls: [] },
  ]) {
    expect(analyzeRepository({ ...input, ...extra }).status).toEqual(
      "attention",
    );
  }
  const conflict = "apps/web/app/(public)/blog/page.tsx";
  expect(
    analyzeRepository({ ...input, paths: [...paths, conflict] }),
  ).toMatchObject({ status: "attention", conflicts: [conflict] });
});

test("source reads are bounded and never include environment, credentials, build output or untrusted paths", () => {
  const unsafe = [
    ".env",
    "secret/package.json",
    "../../index.html",
    "node_modules/sdk/package.json",
    "keys/token/site.ts",
    ".next/app/page.tsx",
    "config/.env/index.html",
    "x\n/package.json",
    "id_rsa",
    "/package.json",
  ];
  expect(repositoryFiles(unsafe)).toEqual([]);
  const files = repositoryFiles([
    ...Array.from({ length: 60 }, (_, i) => `packages/p${i}/package.json`),
    ...Object.keys(site),
  ]);
  expect(files).toHaveLength(24);
  expect(files).toContain("apps/web/app/layout.tsx");
  expect(files).toContain("apps/web/package.json");
});

test("similar domains and ordinary outbound links cannot identify a deployment", () => {
  for (const value of [
    '<link rel="canonical" href="https://studio.example.fake.com"/>',
    '<a href="https://studio.example/">Studio</a>',
  ]) {
    const report = analyzeRepository({
      ...project,
      paths: ["index.html"],
      files: { "index.html": value },
    });
    expect(report.status).toEqual("unrelated");
  }
});

test("static blog pages remain inside their parent application and manual deployment takes precedence", () => {
  const files = {
    CNAME: "studio.example",
    "index.html": "<title>Studio</title>",
    "blog/index.html": "<title>Blog</title>",
  };
  const paths = [...Object.keys(files), "blog/welcome.html"];
  expect(analyzeRepository({ ...project, paths, files })).toMatchObject({
    root: ".",
    layout: "Single site",
    framework: "Static HTML",
    directory: "blog",
    status: "ready",
    format: "HTML",
  });
  const workflow = ".github/workflows/publish.yml";
  expect(
    analyzeRepository({
      ...project,
      paths: [...paths, workflow],
      files: { ...files, [workflow]: "name: Deploy\non: workflow_dispatch" },
    }),
  ).toMatchObject({ status: "attention", deployment: "Manual" });
});

test("Astro content and Vite data collections use the appropriate folder and format", () => {
  const astro = {
    "astro.config.mjs": "export default {site:'https://studio.example/'}",
  };
  const vite = {
    "vite.config.ts": "export default {}",
    "index.html": '<link rel="canonical" href="https://studio.example/" />',
    "src/data/posts.json": '[{"title":"Post","slug":"post","body":"Story"}]',
  };
  expect(
    analyzeRepository({
      ...project,
      paths: [...Object.keys(astro), "src/content/blog/new.md"],
      files: astro,
    }),
  ).toMatchObject({
    framework: "Astro",
    directory: "src/content/blog",
    format: "Markdown",
  });
  expect(
    analyzeRepository({ ...project, paths: Object.keys(vite), files: vite }),
  ).toMatchObject({ framework: "Vite", directory: "src/data", format: "JSON" });
});

test("long descriptive article slugs stay visible without admitting opaque tokens", () => {
  expect(
    safeRepositoryPath(
      "src/content/resources/comparing-indexing-options-for-large-catalogues.mdx",
    ),
  ).toBe(true);
  for (const path of [
    "a".repeat(40),
    "sk-proj-" + "credential".repeat(4),
    "github_pat_" + "abcde-".repeat(9),
    "12345678-12345678-12345678-12345678-12345678",
  ]) {
    expect(safeRepositoryPath("content/" + path + ".md")).toBe(false);
  }
});

test("an index that links public article routes is reused across content section names", () => {
  const files = {
    ...site,
    "apps/web/app/(public)/resources/page.tsx":
      '<a href="/resources/paper-guide">Complete guide</a>',
    "apps/web/app/(public)/resources/paper-guide/page.tsx":
      "<article>Picking paper</article>",
  };
  const report = analyzeRepository({
    ...project,
    paths: Object.keys(files),
    files,
  });
  expect(report).toMatchObject({
    status: "ready",
    directory: "apps/web/app/(public)/resources",
    format: "Page routes",
    sections: [
      {
        index: "apps/web/app/(public)/resources/page.tsx",
        examples: ["apps/web/app/(public)/resources/paper-guide/page.tsx"],
        structuredData: [],
      },
    ],
  });
});

test("a dataset collection is disclosed without assuming it accepts general guides", () => {
  const files = {
    ...site,
    "apps/web/app/research/page.tsx":
      '<Link href="/research/study">Report</Link>',
    "apps/web/app/research/study/page.tsx": 'const graph={"@type":"Dataset"}',
    "apps/web/app/research/forms/page.tsx": "<article>Unlinked</article>",
  };
  const report = analyzeRepository({
    ...project,
    paths: Object.keys(files),
    files,
  });
  expect(report).toMatchObject({
    status: "blog_required",
    directory: null,
    sections: [
      {
        index: "apps/web/app/research/page.tsx",
        examples: ["apps/web/app/research/study/page.tsx"],
        structuredData: ["Dataset"],
      },
    ],
  });
});

test("article pages in an existing research collection are kept in place", () => {
  const files = {
    ...site,
    "apps/web/app/research/page.tsx":
      '<Link href="/research/study">Article</Link>',
    "apps/web/app/research/study/page.tsx": 'const graph={"@type":"Article"}',
  };
  const report = analyzeRepository({
    ...project,
    paths: Object.keys(files),
    files,
  });
  expect(report).toMatchObject({
    status: "ready",
    directory: "apps/web/app/research",
    format: "Page routes",
  });
});

test("unconventional public section names require linked, evidenced content", () => {
  const files = {
    ...site,
    "apps/web/app/field-notes/page.tsx":
      '<Link href="/field-notes/print-catalog">Notes</Link>',
    "apps/web/app/field-notes/print/page.tsx": "<article>Other</article>",
    "apps/web/app/field-notes/print-catalog/page.tsx":
      "<article>Printing</article>",
    "apps/web/app/admin/page.tsx": '<Link href="/admin/user">User</Link>',
    "apps/web/app/admin/user/page.tsx": "<article>Profile</article>",
  };
  const paths = Object.keys(files);
  expect(repositoryFiles(paths)).not.toContain("apps/web/app/admin/page.tsx");
  expect(analyzeRepository({ ...project, paths, files })).toMatchObject({
    directory: "apps/web/app/field-notes",
    sections: [
      { examples: ["apps/web/app/field-notes/print-catalog/page.tsx"] },
    ],
  });
});
