import { parse } from "@babel/parser";
import type {
  Expression,
  SpreadElement,
  ArgumentPlaceholder,
} from "@babel/types";
import { archive } from "./prepare";
import { PreviewError } from "./docker";
import type { prepare } from "./build";

function literal(
  value: Expression | SpreadElement | ArgumentPlaceholder | undefined | null,
): unknown {
  if (!value) return;
  if (
    value.type === "StringLiteral" ||
    value.type === "BooleanLiteral" ||
    value.type === "NumericLiteral"
  )
    return value.value;
  if (value.type === "ArrayExpression") return value.elements.map(literal);
  if (value.type !== "ObjectExpression") return;
  const result: Record<string, unknown> = Object.create(null);
  for (const property of value.properties) {
    if (
      property.type !== "ObjectProperty" ||
      property.computed ||
      property.key.type !== "Identifier"
    )
      continue;
    result[property.key.name] = literal(property.value as Expression);
  }
  return result;
}

function googleFonts(files: Map<string, Buffer>) {
  const inputs: { name: string; args: unknown }[] = [];
  for (const [path, body] of files) {
    if (
      !/\.[cm]?[jt]sx?$/.test(path) ||
      !body.includes("next/font/google") ||
      body.length > 500000
    )
      continue;
    const program = parse(body.toString(), {
      sourceType: "module",
      plugins: ["jsx", "typescript"],
      errorRecovery: true,
    }).program;
    const names = new Map<string, string>();
    for (const stmt of program.body) {
      if (
        stmt.type === "ImportDeclaration" &&
        stmt.source.value === "next/font/google"
      ) {
        for (const spec of stmt.specifiers)
          if (
            spec.type === "ImportSpecifier" &&
            spec.imported.type === "Identifier"
          )
            names.set(spec.local.name, spec.imported.name);
      }
      const declaration =
        stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt;
      if (declaration?.type !== "VariableDeclaration") continue;
      for (const { init } of declaration.declarations) {
        if (
          init?.type !== "CallExpression" ||
          init.callee.type !== "Identifier"
        )
          continue;
        const name = names.get(init.callee.name);
        if (name) inputs.push({ name, args: literal(init.arguments[0]) });
      }
    }
  }
  if (inputs.length > 32) throw new PreviewError("UNSUPPORTED_FONTS");
  return inputs;
}

const cssUrls = String.raw`
const base='next/dist/compiled/@next/font/dist/google/';
const {validateGoogleFontFunctionCall}=require(base+'validate-google-font-function-call');
const {getFontAxes}=require(base+'get-font-axes');
const {getGoogleFontsUrl}=require(base+'get-google-fonts-url');
const list=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(list.map(({name,args})=>{
 const f=validateGoogleFontFunctionCall(name,args);
 return getGoogleFontsUrl(f.fontFamily,getFontAxes(f.fontFamily,f.weights,f.styles,f.selectedVariableAxes),f.display);
})));
`;

async function resource(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || Number(response.headers.get("content-length")) > 4000000)
    throw new PreviewError("FONT_UNAVAILABLE");
  return Buffer.from(await response.arrayBuffer());
}

export async function fonts({
  files,
  dir,
  exec,
}: Awaited<ReturnType<typeof prepare>>) {
  const source = googleFonts(files);
  if (!source.length) return [];
  const paths: unknown[] = JSON.parse(
    (
      await exec(dir, ["node", "-e", cssUrls], JSON.stringify(source))
    ).toString(),
  );
  if (!Array.isArray(paths) || paths.length !== source.length)
    throw new PreviewError("UNSUPPORTED_FONTS");
  const css: Record<string, string> = {};
  const blobs = new Map<string, Buffer>();
  const mapped = new Map<string, string>();
  for (const [i, url] of paths.entries()) {
    if (
      typeof url !== "string" ||
      url.length > 1024 ||
      !/^https:\/\/fonts\.googleapis\.com\/css2\?family=[a-z0-9+ ]+(?::[a-z,0-9@.;-]+)?&display=[a-z]+$/i.test(
        url,
      ) ||
      new URL(url).searchParams.get("family")?.split(":")[0] !==
        source[i]!.name.replaceAll("_", " ")
    )
      throw new PreviewError("UNSUPPORTED_FONTS");
    if (css[url]) continue;
    const stylesheet = (await resource(url)).toString();
    const links = [
      ...new Set(
        stylesheet.match(/https:\/\/fonts\.gstatic\.com\/s\/[\w./-]+\.woff2?/g),
      ),
    ];
    if (!links.length || mapped.size + links.length > 96)
      throw new PreviewError("UNSUPPORTED_FONTS");
    for (const link of links)
      if (!mapped.has(link))
        mapped.set(
          link,
          "face" + mapped.size + link.slice(link.lastIndexOf(".")),
        );
    for (let i = 0; i < links.length; i += 6)
      await Promise.all(
        links.slice(i, i + 6).map(async (link) => {
          const file = mapped.get(link)!;
          if (!blobs.has(file)) blobs.set(file, await resource(link));
        }),
      );
    css[url] = stylesheet.replace(
      /https:\/\/fonts\.gstatic\.com\/s\/[\w./-]+\.woff2?/g,
      (url) => "/tmp/" + mapped.get(url),
    );
  }
  blobs.set("fonts.json", Buffer.from(JSON.stringify(css)));
  await exec("/tmp", ["tar", "-xf", "-"], await archive(blobs));
  return ["NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/tmp/fonts.json"];
}
