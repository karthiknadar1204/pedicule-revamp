export type ArticleStore = {
  format: "json" | "code" | "file";
  path: string;
  collection: string[];
  slugKey: string;
  titleKey: string;
  fields: string[];
  order: "start" | "end" | "sorted";
  matched: number;
};

export type NativeImplementation = {
  root: string;
  framework: string;
  packageManager: "npm" | "pnpm" | "bun" | "yarn" | null;
  buildCommand: string | null;
  routing: string;
  articleRoutes: string[];
  exampleRoutes: string[];
  articles: {
    kind:
      | "markdown"
      | "mdx"
      | "structured"
      | "pages"
      | "forwarded"
      | "uncertain"
      | "none";
    directory: string | null;
    pattern: string | null;
    template: string | null;
    frontmatter: string[];
    dated: boolean;
    bodyHeading: boolean;
    store: ArticleStore | null;
    reason: string;
  };
  occupied: string[];
  suggestedRoute: string | null;
  forwarded: string[];
  layouts: string[];
  components: string[];
  styles: string[];
  fonts: string[];
  colors: string[];
  metadata: string[];
  openGraph: string[];
  sitemaps: string[];
  images: string[];
  internalLinks: string[];
};
