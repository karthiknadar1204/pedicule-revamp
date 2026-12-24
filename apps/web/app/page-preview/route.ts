import { unstable_cache } from "next/cache";
import {
  crawlReport,
  insideWebsite,
  resourceId,
  siteState,
} from "@repo/contracts";
import { request } from "../dashboard/api";
import { workspacePath } from "../dashboard/paths";
import { renderPage } from "./render";

const rendering = new Map<string, Promise<string>>();
const failed = new Map<string, number>();
const image = unstable_cache(
  async (page: string, site: string, exclusions: string[], key: string) => {
    const pending = rendering.get(key);
    if (pending) return pending;
    if (rendering.size >= 3 || (failed.get(key) ?? 0) > Date.now())
      throw new Error("Preview busy");
    const capture = renderPage(page, site, exclusions).then((buffer) =>
      buffer.toString("base64"),
    );
    rendering.set(key, capture);
    try {
      return await capture;
    } catch (error) {
      if (failed.size >= 200) failed.clear();
      failed.set(key, Date.now() + 600000);
      throw error;
    } finally {
      rendering.delete(key);
    }
  },
  ["page-preview-v2"],
  { revalidate: 30 * 86400 },
);

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const workspace = resourceId.safeParse(params.get("workspace"));
  const project = resourceId.safeParse(params.get("project"));
  const page = params.get("page");
  const missing = () =>
    new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (
    !workspace.success ||
    !project.success ||
    !page ||
    page.length > 2048 ||
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    return missing();
  const path = workspacePath(workspace.data) + "/projects/" + project.data;
  const [profile, crawl] = await Promise.all([
    request(path + "/site-profile"),
    request(path + "/site/crawl"),
  ]);
  if (!profile?.ok || !crawl?.ok) return missing();
  const site = siteState.safeParse(await profile.json());
  const report = crawlReport.safeParse(await crawl.json());
  if (
    !site.success ||
    !site.data.monitoringAllowed ||
    !insideWebsite(site.data.url, page) ||
    !report.success
  )
    return missing();
  const target = report.data.pages.find((p) => p.url === page);
  if (!target) return missing();
  try {
    const key = [
      workspace.data,
      project.data,
      target.url,
      target.fingerprint,
    ].join(" ");
    const body = await image(
      page,
      site.data.url,
      site.data.profile.exclusions,
      key,
    );
    return new Response(Buffer.from(body, "base64"), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
