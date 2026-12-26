import { parse } from "@babel/parser";
import { load } from "cheerio";
import { marked } from "marked";

export function articleElements(markdown: string) {
  const doc = load(marked.parse(markdown, { async: false }), null, false);
  const sections: { id: string; title: string }[] = [];
  doc("h2").each((i, el) => {
    const id = "section-" + (i + 1);
    sections.push({ id, title: doc(el).text().trim() });
    doc(el).attr("id", id);
  });
  doc("table").each((_, el) => {
    doc(el).wrap('<div style="max-width:100%;overflow-x:auto"></div>');
  });
  const rules = {
    h2: "scroll-margin-top:6rem;font-size:1.6em;line-height:1.18;letter-spacing:-.035em;font-weight:600;margin:1.9em 0 .7em",
    h3: "font-size:1.15em;font-weight:600;line-height:1.35;margin:1.7em 0 .55em",
    p: "margin-block:1em;line-height:1.75;overflow-wrap:anywhere",
    "a[href]":
      "text-decoration:underline;text-underline-offset:.2em;overflow-wrap:anywhere",
    ul: "list-style:disc;padding-inline-start:1.5em",
    ol: "list-style:decimal;padding-inline-start:1.5em",
    li: "margin-block:.5em;line-height:1.65",
    img: "width:100%;height:auto;border-radius:var(--radius, .7em)",
    blockquote:
      "border-inline-start:.2em solid currentColor;padding-inline-start:1em;margin-block:1.5em",
    table:
      "border-collapse:collapse;width:100%;text-align:start;font-size:.94em",
    "th,td":
      "border-bottom:1px solid color-mix(in srgb,currentColor 20%,transparent);padding:.75em;vertical-align:top;text-align:start",
    pre: "overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere",
  };
  for (const [tag, style] of Object.entries(rules))
    doc(tag).attr("style", style);
  return { html: doc.html(), sections };
}

export function includeSitemapRoutes(source: string, urls: string[]) {
  const ast = parse(source, {
    sourceType: "module",
    plugins: ["typescript"],
    errorRecovery: true,
  });
  const exp = ast.program.body.find(
    (n) => n.type === "ExportDefaultDeclaration",
  );
  if (
    exp?.type !== "ExportDefaultDeclaration" ||
    exp.declaration.type !== "FunctionDeclaration" ||
    exp.declaration.params.length ||
    ast.errors?.length
  )
    return null;
  const fn = exp.declaration;
  const result = fn.body.body.at(-1);
  if (
    result?.type !== "ReturnStatement" ||
    !result.argument ||
    !fn.returnType ||
    fn.body.body.length !== 1 ||
    source.includes("existingEntries")
  )
    return null;
  const type = source.slice(fn.returnType.start!, fn.returnType.end!);
  if (!/^:\s*MetadataRoute\.Sitemap$/.test(type)) return null;
  const entries = source.slice(result.argument.start!, result.argument.end!);
  const extra = JSON.stringify(urls.map((url) => ({ url })));
  const replacement =
    "const existingEntries" +
    type +
    " = " +
    entries +
    ";\n  return existingEntries.concat(" +
    extra +
    ".filter(({url}) => !existingEntries.some(entry => entry.url === url)));";
  return (
    source.slice(0, result.start!) + replacement + source.slice(result.end!)
  );
}
