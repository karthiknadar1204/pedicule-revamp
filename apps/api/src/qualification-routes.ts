import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import {
  normalizeWebsite,
  qualification,
  qualificationInput,
  type Qualification,
} from "@repo/contracts";
import { qualifyWebsite } from "worker/website";
import { json } from "./validation";

const pending = "pedicule_setup";
const lifetime = 24 * 60 * 60;

export async function pendingQualification(
  c: Context,
  secret: string,
): Promise<Qualification | null> {
  try {
    const encoded = await getSignedCookie(c, "setup:" + secret, pending);
    if (!encoded) return null;
    const result = qualification.safeParse(
      JSON.parse(Buffer.from(encoded, "base64url").toString()),
    );
    if (!result.success) return null;
    const age = Date.now() - Date.parse(result.data.checkedAt);
    return age >= 0 && age < lifetime * 1000 ? result.data : null;
  } catch {
    return null;
  }
}

export function clearQualification(c: Context) {
  deleteCookie(c, pending, { path: "/" });
}
export function qualificationRoutes(secret: string, origin: string) {
  const app = new Hono();
  const options = {
    httpOnly: true,
    sameSite: "Lax" as const,
    secure: origin.startsWith("https:"),
    path: "/",
  };
  app.use(async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (c.req.method !== "GET" && c.req.header("Origin") !== origin)
      return c.json({ code: "INVALID_ORIGIN" }, 403);
    await next();
  });
  app.get("/", async (c) =>
    c.json({ qualification: await pendingQualification(c, secret) }),
  );
  app.delete("/", (c) => {
    deleteCookie(c, pending, options);
    return c.body(null, 204);
  });
  app.post(
    "/",
    bodyLimit({ maxSize: 4096 }),
    json(qualificationInput),
    async (c) => {
      const input = c.req.valid("json");
      const url = normalizeWebsite(input.url)!.href;
      const prior =
        input.confirmGithub && (await pendingQualification(c, secret));
      const result =
        prior && prior.url === url ? prior : await qualifyWebsite(url);
      if (
        input.confirmGithub &&
        ["unknown", "unsupported"].includes(result.verdict)
      ) {
        result.confirmed = true;
        result.canContinue = true;
      }
      const encoded = Buffer.from(JSON.stringify(result)).toString("base64url");
      if (encoded.length > 3800) {
        deleteCookie(c, pending, options);
        return c.json({ code: "INVALID_INPUT" }, 400);
      }
      await setSignedCookie(c, pending, encoded, "setup:" + secret, {
        ...options,
        maxAge: lifetime,
      });
      return c.json({ qualification: result });
    },
  );
  return app;
}
