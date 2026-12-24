import { safeRepositoryPath } from "@repo/contracts";
import { z } from "zod/mini";

const vercel = z.object({
  rewrites: z.array(
    z.object({
      source: z.string(),
      destination: z.string(),
      has: z.optional(z.unknown()),
      missing: z.optional(z.unknown()),
    }),
  ),
});

const restricted =
  /\/(?:api|admin|auth|account|dashboard|graphql|internal|private|sign-?in|sign-?out|login|logout|checkout|cart|token|webhook|settings|wp-admin)(?:\/|$)/i;

export function rewriteFiles(root: string) {
  const prefixes = root === "." ? [""] : [root + "/", ""];
  return prefixes
    .flatMap((prefix) =>
      ["vercel.json", "_redirects", "public/_redirects"].map(
        (file) => prefix + file,
      ),
    )
    .filter(safeRepositoryPath);
}

function rewrites(path: string, text: string) {
  if (path.endsWith("vercel.json")) {
    try {
      return vercel
        .parse(JSON.parse(text))
        .rewrites.filter((rule) => !rule.has && !rule.missing);
    } catch {
      return [];
    }
  }
  return text.split(/\r?\n/).flatMap((line) => {
    const [source, destination, status, condition] = line.trim().split(/\s+/);
    return source &&
      destination &&
      !condition &&
      (status === "200" || status === "200!")
      ? [{ source, destination }]
      : [];
  });
}

export function publicSections(files: Record<string, string>) {
  const sections = new Set<string>();
  for (const [path, text] of Object.entries(files)) {
    const rules = new Map(
      rewrites(path, text).map(({ source, destination }) => [
        source,
        destination,
      ]),
    );
    for (const [source, target] of rules) {
      const match =
        /^((?:\/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]{0,47}){1,5})\/(\*|:\w+\*)$/u.exec(
          source,
        );
      const section = match?.[1];
      if (!section || restricted.test(section)) continue;
      const destination = rules.get(section);
      if (
        !destination ||
        !/^(?:https:\/\/[\w.-]+)?(?:\/[\p{L}\p{M}\p{N}_-]+)+$/u.test(
          destination,
        )
      )
        continue;
      const suffix = match[2] === "*" ? ":splat" : match[2];
      if (target === destination + "/" + suffix) sections.add(section);
    }
  }
  return [...sections].slice(0, 8);
}
