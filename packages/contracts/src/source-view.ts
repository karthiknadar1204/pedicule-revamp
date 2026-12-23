import { z } from "zod/mini";
import { item } from "./text";

export const publisher = z.enum([
  "publication",
  "directory",
  "forum",
  "institution",
  "vendor",
  "unknown",
]);
export type Publisher = z.infer<typeof publisher>;

export const sourceFilters = z.object({
  view: z.optional(
    z.enum([
      "domains",
      "pages",
      "owned",
      "opportunities",
      "compare",
      "traffic",
    ]),
  ),
  q: z.optional(item(160)),
  ownership: z.optional(z.enum(["external", "owned"])),
  publisher: z.optional(publisher),
  domain: z.optional(item(253)),
  presence: z.optional(z.enum(["missed", "mentioned"])),
  rival: z.optional(item(120)),
});
export type SourceFilters = z.infer<typeof sourceFilters>;
