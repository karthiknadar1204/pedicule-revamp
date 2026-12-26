import { expect, test } from "bun:test";
import type {
  EditorialClaim,
  EvidencePage,
  EvidenceSite,
  EvidenceUnread,
} from "@repo/contracts";
import {
  literalFacts,
  consolidate,
  productQuotes,
} from "../src/article-evidence-facts";
import { pageSource } from "../src/article-evidence-sources";
import { citationChecks, inspectSource } from "../src/editorial-live";

const domain = "studio.example.org";
const offer = "Evening classes cost $29.";
const schedule = "Lessons run from Tuesday through Friday.";
const page: EvidencePage = {
  url: "https://college.edu/classes",
  title: "Class times",
  publishedAt: null,
  wordCount: 12,
  headings: [],
  text: [offer, schedule].join("\n"),
};
const site: EvidenceSite = {
  url: "https://" + domain,
  name: "Studio",
  about: "Studio teaches language classes.",
  tone: "",
  ownerFacts: [],
  rivals: [],
  pages: [],
  queries: [],
  alreadyRanks: null,
};
const facts = consolidate(
  literalFacts(
    page,
    JSON.stringify({
      facts: [offer, schedule].map((quote) => ({ quote, claim: quote })),
    }),
  ),
  "en",
);
const sheet = { facts, site, sources: [pageSource(page, "en", 1)] };
const citation = {
  url: page.url,
  title: "Tuition",
  internal: false,
  factIds: facts.map((f) => f.id),
  section: "Courses",
};
const claim: EditorialClaim = {
  text: "Evening classes are $29.",
  verdict: "supported",
  quote: offer,
  reason: "Price",
  confidence: 0.9,
  factIds: [facts[0]!.id],
};
const [check] = citationChecks(sheet, [citation], [claim]);
function result(text: string) {
  return inspectSource(check!, { ok: true, page: { ...page, text } }, domain);
}

test("the selected quotation stays attached to its URL across headings, spacing, punctuation and URL fragments", () => {
  expect(facts).toHaveLength(2);
  const checks = citationChecks(
    sheet,
    [citation, { ...citation, url: page.url + "#evenings" }],
    [claim, claim],
  );
  expect(checks).toHaveLength(1);
  expect(checks[0]?.passages).toHaveLength(1);
  expect(result("## Tuition\n\nEvening classes\n  cost $ 29.")).toEqual([]);
  expect(result(schedule)).toMatchObject([
    {
      code: "source_changed",
      severity: "block",
      passage: page.url,
      factIds: [facts[0]!.id],
    },
  ]);
  for (const value of ["$299", "$29.50", "€29", "$9"]) {
    expect(result(offer.replace("$29", value) + "\n" + schedule)[0]?.code).toBe(
      "source_changed",
    );
  }
});
test("unrelated facts can change while the actual claim stays supported, including indirect and unjudged references", () => {
  expect(result(offer)).toEqual([]);
  expect(citationChecks(sheet, [], [claim])).toEqual([check!]);
  const [general] = citationChecks(sheet, [citation], []);
  expect(
    inspectSource(
      general!,
      { ok: true, page: { ...page, text: schedule } },
      domain,
    ),
  ).toEqual([]);
  expect(
    inspectSource(
      general!,
      { ok: true, page: { ...page, text: "Unavailable" } },
      domain,
    )[0]?.code,
  ).toBe("source_changed");
  expect(citationChecks(sheet, [], [{ ...claim, factIds: ["f404"] }])).toEqual(
    [],
  );
});
test("first-party plan rows must still contain the selected offer, excluding generated site summaries", () => {
  const own = {
    ...page,
    url: site.url + "/pricing",
    text: "## Standard\n$29\n50 credits\n## Business\n$120\n150 credits",
  };
  const says = productQuotes(
    own,
    literalFacts(
      own,
      JSON.stringify({ facts: [{ quote: "$29", claim: "Standard price" }] }),
    ),
  );
  expect(says).toEqual(["Standard · $29 · 50 credits"]);
  const owner = {
    ...sheet,
    site: {
      ...site,
      pages: [
        {
          n: 1,
          url: own.url,
          title: "Pricing",
          why: "Offer",
          snippet: "Annual",
          says,
        },
      ],
    },
  };
  const link = { ...citation, url: own.url, internal: true, factIds: ["S1"] };
  const [offerCheck] = citationChecks(
    owner,
    [link],
    [{ ...claim, quote: says[0], factIds: ["S1"] }],
  );
  expect(inspectSource(offerCheck!, { ok: true, page: own }, domain)).toEqual(
    [],
  );
  expect(
    inspectSource(
      offerCheck!,
      { ok: true, page: { ...own, text: own.text.replace("$29", "$49") } },
      domain,
    )[0]?.code,
  ).toBe("source_changed");
  const [general] = citationChecks(
    owner,
    [link],
    [{ ...claim, quote: "Pricing. Annual", factIds: ["S1"] }],
  );
  expect(general!.passages).toEqual([]);
  expect(inspectSource(general!, { ok: true, page }, domain)[0]?.code).toBe(
    "broken_link",
  );
});
test("removed evidence and private destinations block, temporary provider failures remain visible separately", () => {
  function read(reason: EvidenceUnread["reason"], why: string) {
    return inspectSource(
      check!,
      { ok: false, unread: { reason, why, url: page.url } },
      domain,
    )[0];
  }
  expect(read("blocked-status", "HTTP 410")?.code).toBe("broken_link");
  expect(read("blocked-status", "HTTP 404")?.severity).toBe("block");
  expect(read("private", "Destination is not public.")?.severity).toBe("block");
  expect(read("too-short", "Short response")?.code).toBe("source_changed");
  expect(read("blocked-status", "HTTP 429")?.severity).toBe("warning");
  expect(read("timeout", "Timed out.")?.code).toBe("source_unavailable");
});
