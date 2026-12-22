import { z } from "zod/mini";
import { brandNames, hostname, normalizeWebsite } from "./sites";
import { bounded, item } from "./text";
import { resourceId } from "./workspaces";

const name = item(120);
const evidence = bounded(1000);
const aliasList = z.array(name).check(z.maxLength(20));
const aliasFields = { aliases: aliasList, exclusions: aliasList, evidence };

function distinct(values: string[]) {
  return (
    new Set(values.map((value) => value.toLowerCase())).size === values.length
  );
}

function distinctAliases({
  aliases,
  exclusions,
}: {
  aliases: string[];
  exclusions: string[];
}) {
  return distinct([...aliases, ...exclusions]);
}

export const labelInput = z.strictObject({ name, evidence });
export const label = z.object({ id: resourceId, ...labelInput.shape });
export const aliases = z
  .strictObject(aliasFields)
  .check(z.refine(distinctAliases));
export const libraryProduct = z.object({
  id: resourceId,
  name,
  ...aliasFields,
});
export const rivalInput = z
  .strictObject({
    name,
    ...aliasFields,
    domains: z.array(hostname).check(z.maxLength(10), z.refine(distinct)),
    confirmed: z.boolean(),
  })
  .check(z.refine(distinctAliases));
export const rival = z.object({ id: resourceId, ...rivalInput.shape });
const market = item(120);
const language = item(35).check(
  z.refine((value) => {
    try {
      return Intl.getCanonicalLocales(value).length === 1;
    } catch {
      return false;
    }
  }),
);
export const libraryContext = z.object({
  company: item(160),
  brandNames: z.optional(brandNames),
  hostname,
  subdomains: z.optional(z.array(hostname)),
  exclusions: z.optional(z.array(z.string())),
  url: item(2048),
  language,
  market,
  products: z.array(libraryProduct),
  buyers: z.array(label),
  topics: z.array(label),
  competitors: z.array(rival),
});
const revision = z.int().check(z.positive());
const track = z.enum(["monitoring", "experiment"]);
export const questionKind = z.enum(["discovery", "branded", "comparison"]);
export const questionStatus = z.enum([
  "draft",
  "approved",
  "paused",
  "archived",
]);
export const specificity = z.enum(["general", "mid", "niche"]);
export const questionInput = z.strictObject({
  text: item(1000),
  language,
  market,
  productId: resourceId,
  buyerId: resourceId,
  topicId: resourceId,
  specificity: z.optional(specificity),
  journey: z.enum(["awareness", "consideration", "decision", "retention"]),
  intent: item(120),
  constraints: bounded(500),
  targetUrl: item(2048).check(
    z.refine(
      (url) => /^https?:\/\//i.test(url) && normalizeWebsite(url) !== null,
    ),
  ),
  source: z.enum(["manual", "csv", "template", "variant", "onboarding"]),
  track,
  evidence,
});
export const questionEdit = z.strictObject({
  ...questionInput.shape,
  revision,
});
export const question = z.object({
  ...questionEdit.shape,
  id: resourceId,
  status: questionStatus,
  kind: questionKind,
});
export const questionImport = z.strictObject({
  questions: z.array(questionInput).check(z.minLength(1), z.maxLength(100)),
});
export const reviewInput = z.strictObject({
  items: z.array(z.strictObject({ id: resourceId, revision })).check(
    z.minLength(1),
    z.maxLength(100),
    z.refine((items) => distinct(items.map((item) => item.id))),
  ),
  status: questionStatus,
});
const attribution = {
  actorName: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
};
export const review = z.object({ question, ...attribution });
export const libraryFilters = z.strictObject({
  productId: z.optional(resourceId),
  buyerId: z.optional(resourceId),
  topicId: z.optional(resourceId),
  market: z.optional(market),
  status: z.optional(questionStatus),
  kind: z.optional(questionKind),
  track: z.optional(track),
  query: z.optional(bounded(1000)),
});
export const viewInput = z.strictObject({
  name: item(80),
  filters: libraryFilters,
});
export const libraryView = z.object({ id: resourceId, ...viewInput.shape });
export const setSummary = z.object({
  id: resourceId,
  version: revision,
  count: z.int().check(z.positive()),
  ...attribution,
});
export const questionSet = z.object({
  ...setSummary.shape,
  context: libraryContext,
  questions: z.array(question),
});
export const libraryState = z.object({
  ...libraryContext.shape,
  prompts: z.array(question),
  sets: z.array(setSummary),
  views: z.array(libraryView),
});

export type LabelInput = z.infer<typeof labelInput>;
export type Label = z.infer<typeof label>;
export type Aliases = z.infer<typeof aliases>;
export type LibraryProduct = z.infer<typeof libraryProduct>;
export type RivalInput = z.infer<typeof rivalInput>;
export type Rival = z.infer<typeof rival>;
export type LibraryContext = z.infer<typeof libraryContext>;
export type QuestionInput = z.infer<typeof questionInput>;
export type QuestionEdit = z.infer<typeof questionEdit>;
export type QuestionImport = z.infer<typeof questionImport>;
export type QuestionKind = z.infer<typeof questionKind>;
export type QuestionStatus = z.infer<typeof questionStatus>;
export type Question = z.infer<typeof question>;
export type ReviewInput = z.infer<typeof reviewInput>;
export type Review = z.infer<typeof review>;
export type LibraryFilters = z.infer<typeof libraryFilters>;
export type ViewInput = z.infer<typeof viewInput>;
export type LibraryView = z.infer<typeof libraryView>;
export type SetSummary = z.infer<typeof setSummary>;
export type QuestionSet = z.infer<typeof questionSet>;
export type LibraryState = z.infer<typeof libraryState>;
