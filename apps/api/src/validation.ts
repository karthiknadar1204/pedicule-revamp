import type { memberId, resourceId } from "@repo/contracts";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";

export function json<T>(schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}) {
  return validator("json", (value, c) => {
    const result = schema.safeParse(value);
    return result.success
      ? result.data
      : c.json({ code: "INVALID_INPUT" }, 400);
  });
}

export function id(value: string, schema: typeof resourceId | typeof memberId) {
  const result = schema.safeParse(value);
  if (!result.success) throw new HTTPException(404);
  return result.data;
}
