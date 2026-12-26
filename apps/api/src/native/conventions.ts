import { posix } from "node:path";

function typography(text: string, fonts: Set<string>) {
  for (const m of text.matchAll(
    /import\s*\{([^}]{1,600})\}\s*from\s*["']next\/font\/google["']/g,
  )) {
    for (const part of m[1]!.split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0]!;
      if (/^[A-Za-z][\w]{0,56}$/.test(name))
        fonts.add(name.replaceAll("_", " "));
    }
  }
  for (const m of text.matchAll(
    /(?:font-family|--font-[\w-]+)\s*:\s*["']?([A-Za-z][\w -]{0,56})["']?\s*[,;}]/gi,
  )) {
    fonts.add(m[1]!.trim());
  }
  if (/next\/font\/local/.test(text)) fonts.add("Local font");
}

function palette(text: string, colors: Set<string>) {
  for (const m of text.matchAll(
    /(?:^|[;{])\s*(--[\w-]{1,60}|(?:background|border|color|background-color|border-color))\s*:\s*(#[a-f\d]{3,8}\b|(?:oklch|rgba?|hsla?|hwb|lab|lch)\([\d.,%\s/+-]{3,64}\))/gim,
  )) {
    const name = m[1]!;
    if (/(?:secret|key|token|password|private|auth)/i.test(name)) continue;
    colors.add(name + ": " + m[2]!.replace(/\s+/g, " "));
    if (colors.size >= 24) return;
  }
}

function priority(path: string) {
  if (
    /(?:^|\/)(layout|_app|\+layout|globals?|theme|styles?|main|app)\./i.test(
      path,
    )
  )
    return 0;
  if (
    /(?:blog|article|guide|post|header|footer|site|metadata|layout|brand|theme|navigation)/i.test(
      path,
    )
  )
    return 1;
  return 2;
}

export function conventions(
  paths: string[],
  files: ReadonlyMap<string, string>,
) {
  const layouts: string[] = [],
    components: string[] = [],
    metadata: string[] = [],
    openGraph: string[] = [],
    sitemaps: string[] = [];
  const images = new Set<string>(),
    styles = new Set<string>(),
    fonts = new Set<string>(),
    colors = new Set<string>();
  for (const path of [...paths].sort((a, b) => priority(a) - priority(b))) {
    if (
      /(?:^|\/)(?:layouts\/|layout\.|_app\.|_document\.|\+layout\.|default\.vue)/i.test(
        path,
      )
    )
      layouts.push(path);
    if (
      /(?:^|\/)(?:components?|ui)\//.test(path) &&
      /\.(?:[jt]sx?|astro|vue|svelte)$/i.test(path)
    )
      components.push(path);
    if (/(?:^|\/)(?:opengraph-image|twitter-image|og-image)\./i.test(path))
      openGraph.push(path);
    if (/(?:^|\/)(?:next-)?sitemap(?:[.-]|\/)/i.test(path)) sitemaps.push(path);
    if (/\.(?:css|scss|sass|less|styl)$/.test(path)) styles.add(path);
    if (/\.(?:png|webp|avif|jpe?g|gif|svg)$/i.test(path))
      images.add(posix.dirname(path));
    const source = files.get(path);
    if (!source) continue;
    if (/(?:^|\/)package\.json$/.test(path)) {
      if (/"tailwindcss"\s*:/.test(source)) styles.add("Tailwind CSS");
      if (/"shadcn"\s*:/.test(source)) styles.add("shadcn");
      if (/"(?:styled-components|@emotion\/styled)"\s*:/.test(source))
        styles.add("CSS-in-JS");
      continue;
    }
    if (!/\.(?:[cm]?[jt]sx?|html?|astro|vue|svelte|css|scss|less)$/i.test(path))
      continue;
    if (
      /(?:\b(?:generateMetadata|export\s+(?:const|let)\s+metadata\s*[:=]|metadataBase\s*:|useHead\(|useSeoMeta\()|<meta\b)/.test(
        source,
      )
    )
      metadata.push(path);
    if (
      /\b(?:openGraph|og:(?:title|image|description)|ImageResponse)\b/.test(
        source,
      )
    )
      openGraph.push(path);
    if (
      /\b(?:function\s+sitemap\s*\(|MetadataRoute\.Sitemap\b|generateSitemaps\b)/.test(
        source,
      )
    )
      sitemaps.push(path);
    if (/["']next\/image["']/.test(source)) images.add("next/image");
    if (/["']astro:assets["']/.test(source)) images.add("astro:assets");
    if (/<NuxtImg\b/.test(source)) images.add("NuxtImg");
    if (/<picture\b/i.test(source)) images.add("picture");
    if (/<img\b/i.test(source)) images.add("img");
    if (/@(?:import\s+["']tailwindcss|tailwind\s+utilities)/.test(source))
      styles.add("Tailwind CSS");
    if (fonts.size < 8) typography(source, fonts);
    if (colors.size < 24) palette(source, colors);
  }
  const filesInApp = new Set(paths);
  const features = (list: Set<string>) =>
    [...list]
      .sort((a, b) => Number(filesInApp.has(a)) - Number(filesInApp.has(b)))
      .slice(0, 10);
  return {
    layouts: layouts.slice(0, 6),
    components: components.slice(0, 12),
    metadata: metadata.slice(0, 8),
    openGraph: [...new Set(openGraph)].slice(0, 6),
    sitemaps: [...new Set(sitemaps)].slice(0, 6),
    images: features(images),
    styles: features(styles),
    fonts: [...fonts].slice(0, 8),
    colors: [...colors].slice(0, 16),
  };
}
