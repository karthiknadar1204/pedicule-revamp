import { randomUUID } from "node:crypto";
import { websiteProfile } from "@repo/contracts";
import type { SavedInventory } from "../src/inventory-schema";

export const profile = websiteProfile.parse({
  name: "Studio",
  short: "Language classes for professionals.",
  long: "",
  categories: ["Languages"],
  tags: [],
  language: "en",
  tagline: "",
  audience: "",
  problems: [],
  offerings: [],
  differentiators: [],
  writingStyle: "",
  claims: [],
});
export const url = "https://studio.example.org/";
const text = "Professional language classes";
export function inventory(): SavedInventory {
  const page = {
    url,
    exact: true,
    title: text,
    h1: text,
    headings: [],
    headingLevels: [],
    description: null,
    canonical: url,
    language: "en",
    brand: profile.name,
    published: null,
    modified: null,
    purpose: "home" as const,
    links: [],
    categories: [],
    navigation: [],
    structuredTypes: [],
    structuredData: [],
    text,
    wordCount: 3,
    fingerprint: randomUUID(),
  };
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    source: "bfs",
    url,
    home: page,
    pages: [{ ...page, change: "new", version: 1 }],
    truncated: false,
    removed: [],
    design: { colors: [], fonts: [], logo: null, screenshot: false },
    digest: {
      totalPages: 1,
      averageWordCount: 3,
      newestDate: null,
      oldestDate: null,
      topSections: [],
      categories: [],
      mostLinkedPages: [],
      sampleTitles: [text],
      truncated: false,
      charBudget: 6000,
      charLength: 100,
    },
  };
}
