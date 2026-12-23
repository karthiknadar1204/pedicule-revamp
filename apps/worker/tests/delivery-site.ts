import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { decode, encode, AUTHORITATIVE_ANSWER } from "dns-packet";
import type { PageAuditInput } from "@repo/contracts";
import { audit } from "../src/website/audit";
import type { Network } from "../src/website/network";

export async function deliverySite(handler: (request: Request) => Response) {
  const hostname = "127.0.0.1";
  const address = "216.198.79.1";
  const dns = new Resolver({ timeout: 500, tries: 1 });
  const authority = createSocket("udp4");
  authority.on("message", (data, from) => {
    const { id, questions } = decode(data);
    authority.send(
      encode({
        type: "response",
        flags: AUTHORITATIVE_ANSWER,
        id,
        questions,
        answers: questions
          ?.filter((q) => q.type === "A")
          .map((q) => ({
            name: q.name,
            type: "A",
            data: address,
          })),
      }),
      from.port,
      from.address,
    );
  });
  authority.bind(0, hostname);
  await once(authority, "listening");
  dns.setServers([hostname + ":" + authority.address().port]);
  const server = Bun.serve({ hostname, port: 0, fetch: handler });
  const network: Network = {
    dns,
    send(destination, options) {
      if (destination.hostname !== address) throw new Error("Unexpected site");
      const url = new URL(destination);
      url.host = server.url.host;
      return fetch(url, options);
    },
  };
  return {
    network,
    inspect: (input: PageAuditInput) => audit(network, input),
    async close() {
      authority.close();
      await server.stop(true);
    },
  };
}
