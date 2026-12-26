import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { AUTHORITATIVE_ANSWER, decode, encode, type Answer } from "dns-packet";
import { crawlPage, siteDigest, type CrawlPage } from "@repo/contracts";
import {
  buildDigest,
  crawlBatch,
  type CrawlCursor,
  type CrawlBatch,
} from "../src/website/crawl";
import type { Network } from "../src/website/network";

const loopback = "127.0.0.1";
const address = "216.198.79.1";

export async function serveSite(handler: (url: URL) => Response) {
  const dns = new Resolver({ timeout: 600, tries: 1 });
  const authority = createSocket("udp4");
  authority.on("message", (data, from) => {
    const { id, questions } = decode(data);
    const answers: Answer[] = [];
    for (const { name, type } of questions ?? [])
      if (type === "A") answers.push({ type, name, data: address });
    authority.send(
      encode({
        type: "response",
        id,
        questions,
        answers,
        flags: AUTHORITATIVE_ANSWER,
      }),
      from.port,
      from.address,
    );
  });
  authority.bind(0, loopback);
  await once(authority, "listening");
  dns.setServers([loopback + ":" + authority.address().port]);
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: loopback,
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      url.protocol = "https:";
      url.host = req.headers.get("host")!;
      url.port = "";
      requests.push(url.href);
      return handler(url);
    },
  });
  const network: Network = {
    dns,
    send(destination, options) {
      if (destination.hostname !== address)
        throw new Error("Unexpected network destination");
      return fetch(
        new URL(destination.pathname + destination.search, server.url),
        options,
      );
    },
  };
  return {
    network,
    requests,
    async close() {
      authority.close();
      await server.stop(true);
    },
  };
}

export async function scan(
  network: Network,
  url: string,
  exclusions: string[],
) {
  let cursor: CrawlCursor | null = null;
  const pages: CrawlPage[] = [];
  const batches: CrawlBatch[] = [];
  do {
    const batch = await crawlBatch(url, exclusions, cursor, network);
    batches.push(batch);
    if (batches.length > 150) throw new Error("Crawl did not complete");
    pages.push(...batch.pages.map((p) => crawlPage.parse(p)));
    cursor = JSON.parse(JSON.stringify(batch.cursor));
  } while (cursor);
  return {
    home: batches[0]!.home,
    pages,
    batches,
    digest: siteDigest.parse(buildDigest(pages)),
  };
}

export function html(markup: string) {
  return new Response(markup, { headers: { "Content-Type": "text/html" } });
}
export function missing() {
  return new Response(null, { status: 404 });
}

export async function examples() {
  const clinic = "https://consulta.example/";
  const tooling = "https://gauges.example/";
  const site = await serveSite(({ href }) => {
    if (href === clinic)
      return html(`<html lang="es"><head><title>Clínica Marisma | Fisioterapia</title>
      <meta property="og:site_name" content="Clínica Marisma">
      <meta name="description" content="Fisioterapia y rehabilitación para personas con dolor de espalda y lesiones deportivas en Cádiz."></head>
      <body><nav><a href="/services/rehabilitacion">Rehabilitación</a></nav>
      <h1>Clínica Marisma</h1><h2>Recupera la movilidad</h2>
      <p>Ofrecemos fisioterapia para personas con dolor de espalda y lesiones deportivas en Cádiz.</p>
      <p>Tu fisioterapeuta evalúa tu movilidad y prepara un plan de ejercicios que puedes realizar en casa.</p>
      <p>Llámanos para concertar tu primera visita en la clínica.</p></body></html>`);
    if (href === clinic + "services/rehabilitacion")
      return html(`<html lang="es"><title>Rehabilitación deportiva</title>
      <h1>Rehabilitación tras una lesión</h1>
      <p>En Clínica Marisma adaptamos los ejercicios de fuerza a tu deporte y a tu ritmo de recuperación.</p>
      <p>En cada visita revisamos contigo el plan de ejercicios.</p></html>`);
    if (href === tooling)
      return html(`<html lang="en"><head><title>Fenwick Gauge Works</title>
      <meta property="og:site_name" content="Fenwick Gauge Works"></head><body>
      <nav><a href="/products/bore-gauges">Bore gauges</a><a href="/pricing">Pricing</a></nav>
      <h1>Fenwick Gauge Works</h1><h2>Inspect machined bores on the shop floor</h2>
      <p>We manufacture adjustable bore gauges for CNC machinists and quality engineers.</p>
      <p>Use our gauges to check the internal diameter of turned parts without removing them from the machine.</p>
      <p>Every gauge ships with a signed calibration report.</p>
      <blockquote class="testimonial">A competing brand offers lifetime repairs.</blockquote></body></html>`);
    if (href === tooling + "products/bore-gauges")
      return html(`<html lang="en"><title>Adjustable bore gauges</title>
      <h1>Adjustable bore gauges</h1><p>The replaceable carbide contact points let operators change measuring ranges between production runs.</p>
      <p>Fenwick Gauge Works supplies metric and imperial indicators.</p></html>`);
    if (href === tooling + "pricing")
      return html(`<html lang="en"><title>Gauge quotes</title><h1>Request a quote</h1>
      <p>Pricing depends on bore diameter and required tolerance. Send us your part drawing to request a quote.</p></html>`);
    return missing();
  });
  try {
    return await Promise.all(
      [clinic, tooling].map((url) => scan(site.network, url, [])),
    );
  } finally {
    await site.close();
  }
}
