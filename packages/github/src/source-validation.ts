import { parse } from "@babel/parser";
import { isBuiltin } from "node:module";
import { type ConnectedRepository } from "@repo/contracts";
import { GithubError } from "./http";
import { safePublicationPath, safeSourceText } from "./native-source";

type Files = Record<string, string>;
type Page = { setup: Files; files: Files; path: string; index: string | null };
type Context = {
  repository: ConnectedRepository;
  brief: { topic: { action: string } };
};

const unsafeName =
  /^(?:eval|Function|require|fetch|exec|spawn|setInterval|setTimeout|process|globalThis|global|window|document|navigator|localStorage|sessionStorage|XMLHttpRequest|WebSocket|Deno|Bun|Buffer|constructor|__proto__|prototype|dangerouslySetInnerHTML|srcDoc)$/i;
const activeTag = /^(?:script|iframe|object|embed|form|style|base)$/i;
const activeMarkup =
  /<\s*(?:script|iframe|object|embed|form|style|base)\b|\bon[a-z]+\s*=|\b(?:javascript|vbscript)\s*:|(?:["'=(]|url\()\s*data\s*:|\b(?:eval|require|fetch|exec|spawn|import)\s*\(|\b(?:window|document|process|globalThis|navigator|Deno|Bun)\s*(?:\.[\w$]+|\[)|(?:^|\n)\s*(?:import|export)\s+|@import\b|url\(\s*["']?(?:https?:)?\/\//i;
const forbiddenModule =
  /^(?:node:|bun:|https?:|data:)|(?:^|\/)(?:auth|api|private|admin|server|billing|db|secrets?|env|actions?|middleware|proxy|webhooks?)(?:[./_-]|$)/i;
const code = /\.[cm]?[jt]sx?$/i;

function reject(): never {
  throw new GithubError("GITHUB_UNSAFE");
}

function risks(path: string, text: string) {
  const result: string[] = [];
  if (!code.test(path)) {
    for (const match of text.matchAll(new RegExp(activeMarkup, "ig")))
      result.push(match[0]);
    return result;
  }
  const source = parse(text, {
    sourceType: "unambiguous",
    plugins: /\.[mc]?ts$/.test(path) ? ["typescript"] : ["typescript", "jsx"],
  });
  function visit(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const node = value as Record<string, unknown>;
    if (typeof node.type !== "string") return;
    if (
      node.type === "ImportExpression" ||
      node.type === "Import" ||
      node.type === "WithStatement" ||
      node.type === "DebuggerStatement"
    )
      result.push(node.type);
    if (
      node.type === "Identifier" &&
      typeof node.name === "string" &&
      unsafeName.test(node.name)
    )
      result.push(node.name);
    if (
      node.type === "JSXIdentifier" &&
      typeof node.name === "string" &&
      (unsafeName.test(node.name) ||
        activeTag.test(node.name) ||
        /^on[a-z]+$/i.test(node.name))
    )
      result.push(node.name);
    if (
      node.type === "DirectiveLiteral" &&
      (node.value === "use client" || node.value === "use server")
    )
      result.push(node.value);
    if (
      node.type === "StringLiteral" &&
      typeof node.value === "string" &&
      /^(?:javascript|data|vbscript):/i.test(node.value.trim())
    )
      result.push(node.value);
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportNamedDeclaration" ||
      node.type === "ExportAllDeclaration"
    ) {
      const module = (node.source as { value?: string } | undefined)?.value;
      if (
        module &&
        (isBuiltin(module) ||
          forbiddenModule.test(module) ||
          !node.specifiers ||
          (node.specifiers as unknown[]).length === 0)
      )
        result.push(module);
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(source.program);
  return result;
}

function assertStatic(path: string, before: string, after: string) {
  if (!safeSourceText(after)) reject();
  try {
    const old = risks(path, before);
    for (const item of risks(path, after)) {
      const at = old.indexOf(item);
      if (at < 0) reject();
      old.splice(at, 1);
    }
  } catch {
    reject();
  }
}

function pageSource(
  path: string,
  page: Page,
  repo: ConnectedRepository,
  create: boolean,
) {
  const { root, directory, store } = repo.report;
  if (!safePublicationPath(path, root)) return false;
  const local = root === "." ? path : path.slice(root.length + 1);
  if (
    /(?:^|\/)(?:globals?\.[^.]*css|theme\.[^.]*css|components\/ui\/|styles\/|providers?\/|public\/.*\.[cm]?[jt]sx?$)/i.test(
      local,
    )
  )
    return false;
  if (
    /(?:^|\/)(?:monitoring|tracking|telemetry|analytics|checkout|providers?)(?:[./_-]|$)/i.test(
      local,
    )
  )
    return false;
  if (
    store?.path === path ||
    (!store &&
      directory &&
      directory !== "." &&
      path.startsWith(directory + "/"))
  )
    return true;
  if (store?.path.includes("{slug}")) {
    const [start, end] = store.path.split("{slug}");
    if (
      path.startsWith(start!) &&
      path.endsWith(end!) &&
      !path.slice(start!.length, path.length - end!.length).includes("/")
    )
      return true;
  }
  const target =
    (create ? page.index : page.path)?.split("/").filter(Boolean) ?? [];
  const parts = local.split("/");
  const route = local
    .replace(/^(?:src\/)?(?:app|pages|routes)\//, "")
    .replace(/\([\w-]+\)\//g, "");
  if (
    /^((?:src\/)?(?:app|pages|routes)\/)?sitemap\.(?:[cm]?[jt]s|xml)$/i.test(
      local,
    )
  )
    return create;
  if (
    /(?:^|\/)(?:content|data|markdown)\/|(?:^|[/-])(?:content|registry|renderers)\.[^.]+$/i.test(
      local,
    )
  )
    return true;
  if (target.length && parts.some((p) => target.includes(p.split(".")[0]!)))
    return true;
  if (!create && !target.length && /^(?:page|index|home)\.[^.]+$/i.test(route))
    return true;
  if (!create && /(?:^|\/)(?:components|sections|marketing)\//.test(local))
    return true;
  return false;
}

export function validateSourceChanges(
  job: Context,
  files: Files,
  proposal: Page,
) {
  const create = job.brief.topic.action === "create";
  for (const [path, body] of Object.entries(proposal.setup)) {
    if (!create || !pageSource(path, proposal, job.repository, create))
      reject();
    assertStatic(path, files[path] ?? "", body);
  }
  for (const [path, body] of Object.entries(proposal.files)) {
    if (!pageSource(path, proposal, job.repository, create)) reject();
    assertStatic(path, proposal.setup[path] ?? files[path] ?? "", body);
  }
}
