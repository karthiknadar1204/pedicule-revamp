import { z } from "zod/mini";

export const healthPath = "/api/health/live";

export const apiHealth = z.object({
  service: z.literal("api"),
  status: z.literal("ok"),
  revision: z.string().check(z.minLength(1)),
});

export type ApiHealth = z.infer<typeof apiHealth>;
