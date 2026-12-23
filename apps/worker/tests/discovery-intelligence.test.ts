import { expect, test } from "bun:test";
import type { Opportunity } from "@repo/contracts";
import { groundedChoices } from "../src/discovery-intelligence";
const offer = "Convert ticket histories into customer-facing release notes.";
const pages = [
  {
    page: 1,
    url: "https://releases.example/",
    title: "Releases",
    description: undefined,
    text: offer,
    headings: [],
  },
];
const topic: Opportunity = {
  id: "ticket history",
  title: "Release notes from tickets",
  action: "defer",
  score: 0,
  nextStep: "",
  reason: "",
  sources: [
    { url: "https://tools.example/notes", title: "Update guide", position: 3 },
  ],
  keywords: [],
  questions: [],
  pages: [],
  search: [],
  factors: [],
};
const review: Parameters<typeof groundedChoices>[2]["decisions"][number] = {
  candidate: 1,
  action: "create",
  page: 1,
  quote: offer,
  fit: 0.95,
  pitch: 0.05,
  evergreen: 0.95,
  intent: "informational",
  audience: "Release managers",
  pillar: "Product operations",
  reason: "Tickets can supply release note content.",
  nextStep: "Demonstrate handling internal ticket data.",
  outline: ["Prepare a ticket", "Remove internal detail"],
  coverageGap: "Privacy review before publishing",
  competitor: "tools.example",
};

test("topic decisions can cite only the observed customer pages and ranking domains", () => {
  const decide = (updates: Partial<typeof review>) =>
    groundedChoices([topic], pages, {
      decisions: [{ ...review, ...updates }],
    })[0];
  expect(decide({})).toMatchObject({
    url: pages[0]?.url,
    quote: offer,
    competitor: "tools.example",
  });
  expect(decide({ page: 2 })).toMatchObject({ url: null, quote: null });
  expect(
    decide({
      quote: "An unverified capability.",
      competitor: "unseen.example",
    }),
  ).toMatchObject({ url: null, quote: null, competitor: null });
  expect(() =>
    groundedChoices([topic], pages, { decisions: [review, review] }),
  ).toThrow();
  expect(() => groundedChoices([topic], pages, { decisions: [] })).toThrow();
});
