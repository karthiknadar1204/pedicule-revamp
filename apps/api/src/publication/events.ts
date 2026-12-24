import { Inngest } from "inngest";

export const publicationEvent = "pedicule/publication.requested";

export function publicationClient(env: Record<string, string | undefined>) {
  const isDev = env.INNGEST_DEV === "1";
  if (!isDev && !env.INNGEST_EVENT_KEY) return null;
  return new Inngest({
    id: "pedicule-publisher",
    isDev,
    baseUrl: env.INNGEST_BASE_URL,
    signingKey: env.INNGEST_SIGNING_KEY,
    eventKey: env.INNGEST_EVENT_KEY,
  });
}
