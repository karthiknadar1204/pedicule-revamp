import { expect, test } from "bun:test";
import { compareFact, discoverCompetitors, extractClaims } from "./claim-rules";
import { extractMentions, type MentionEntity } from "./mentions";

const customer: MentionEntity = {
  name: "Acme",
  aliases: ["Acme Studio", "ACM"],
  domains: ["acme.example"],
  exclusions: [],
};
const rival: MentionEntity = { name: "Orbit", aliases: [], exclusions: [] };

function claims(text: string) {
  const found = extractClaims(text, extractMentions(text, [customer, rival]));
  for (const entry of found) {
    expect(text.slice(entry.start, entry.end)).toBe(entry.excerpt);
    expect(entry.excerpt).toContain(entry.company);
  }
  return found.map(({ company, plan, attribute, value }) => [
    company,
    plan,
    attribute,
    value,
  ]);
}

test("discovery keeps evidence, deduplicates names and uses only matching citation hosts", () => {
  const text = [
    "## 1) Canva (AI + bulk workflow)",
    "Best for: online stores",
    "- **Features:** a variety of filters",
    "2. **PhotoRoom** — fast",
    "## 3. [Pixelcut](https://pixelcut.ai/bulk)",
    "4) **Remove.bg**",
    "Use **Photo Room**, **ACM**, **Acme Studio**, or **Acme**.",
    "Orbit supports payroll.",
  ].join("\n");
  const candidates = discoverCompetitors(
    text,
    [
      "https://canva.attacker.example/fake",
      "https://www.photoroom.com/batch",
      "https://acme.example/buy",
      "https://pixelcut.ai/bulk",
    ],
    [customer],
  );
  expect(candidates.map(({ name, domain }) => [name, domain])).toEqual([
    ["Canva", null],
    ["PhotoRoom", "photoroom.com"],
    ["Pixelcut", "pixelcut.ai"],
    ["Remove.bg", "remove.bg"],
    ["Orbit", null],
  ]);
  for (const { excerpt, start, end, name } of candidates) {
    expect(text.slice(start, end)).toBe(excerpt);
    expect(excerpt).toContain(name);
  }
});

test("discovery drops generic headings, source-only links, code and reviewed domains", () => {
  const text = [
    "# Best AI Tools",
    "## Product Photography",
    "### Top Picks",
    "**Pricing**",
    "**Best for**",
    "**Affordable AI tools**",
    "**Background Removal**",
    "**₹500**",
    "([tools.example](https://tools.example/pricing))",
    "![Sample](https://example.org)",
    "1. **Acme**",
    "2. **Orbit**",
    "```",
    "## CodeVendor",
    "```",
  ].join("\n");
  expect(
    discoverCompetitors(
      text,
      ["https://acme.example/a"],
      [{ ...rival, domains: ["acme.example"] }],
    ),
  ).toEqual([]);
});

test("prices keep separate plans, cadence and currency while equivalent wording groups together", () => {
  expect(
    claims(
      [
        "🚀 Acme Pro costs $19 per month. Orbit Basic is ₹1,200/year.",
        "Acme’s Pro plan is USD 19.00/mo.",
        "Acme Basic: $12/month.",
        "Acme Studio costs €30 annually.",
      ].join("\n"),
    ),
  ).toEqual([
    ["Acme", "Pro", "price", "USD 19/month"],
    ["Orbit", "Basic", "price", "INR 1200/year"],
    ["Acme", "Pro", "price", "USD 19/month"],
    ["Acme", "Basic", "price", "USD 12/month"],
    ["Acme", "", "price", "EUR 30/year"],
  ]);
});

test("features group paraphrases while keeping exact spans and negative findings", () => {
  const text = [
    "Acme supports background removal. Orbit does not support background removal.",
    "Acme removes backgrounds.",
    "## 1) Orbit (AI + bulk workflow)",
    "- **Best for:** small stores",
    "- **Features:** Background removal, batch editing",
    "## 2) OtherBrand",
    "- **Features:** Accounting",
  ].join("\n");
  expect(claims(text)).toEqual([
    ["Acme", "", "background removal", "yes"],
    ["Orbit", "", "background removal", "no"],
    ["Acme", "", "background removal", "yes"],
    ["Orbit", "", "background removal", "yes"],
    ["Orbit", "", "batch editing", "yes"],
  ]);
});

test("unsupported or ambiguous evidence stays out of the register", () => {
  const text =
    "Acme may cost $19. Orbit is great. OtherVendor costs $19. Acme costs $5–$10 a month. Does Acme support SSO?";
  expect(claims(text)).toEqual([]);
  const different = "Acme costs $5.";
  const mentions = extractMentions(different, [customer]);
  expect(extractClaims("Test costs $5.", mentions)).toEqual([]);
  expect(
    extractClaims(
      different,
      mentions.map((m) => ({ ...m, kind: "domain" })),
    ),
  ).toEqual([]);
  expect(
    extractClaims(
      different,
      mentions.map((m) => ({ ...m, review: "ambiguous" })),
    ),
  ).toEqual([]);
});

const price = {
  company: "Acme",
  productId: "1",
  market: "India",
  plan: "Pro",
  attribute: "price",
  value: "USD 19/month",
};
const source = {
  ...price,
  value: "$19 per month",
  validFrom: "2026-01-01",
  validTo: "2026-02-28",
  independent: false,
};

test("only approved facts in the matching product, market, plan and effective period inform a verdict", () => {
  const facts = [
    source,
    { ...source, validFrom: "2026-03-01", validTo: null, value: "$29/mo" },
  ];
  const verdict = (day: string) => compareFact(price, day, facts, "Acme");
  expect(verdict("2025-12-31")).toBe("unverified");
  expect(verdict("2026-02-28")).toBe("supported");
  expect(verdict("2026-03-01")).toBe("contradicted");
  expect(compareFact(price, "2026-03-01", [source], "Acme")).toBe("stale");
  for (const change of [
    { plan: "Basic" },
    { market: "USA" },
    { productId: "2" },
    { company: "Orbit" },
  ]) {
    expect(
      compareFact({ ...price, ...change }, "2026-03-01", facts, "Acme"),
    ).toBe("unverified");
  }
});

test("a competing claim needs independent evidence to be contradicted", () => {
  const fact = { ...source, value: "$20/month" };
  expect(compareFact(price, "2026-01-01", [fact], "Orbit")).toBe("unverified");
  expect(
    compareFact(price, "2026-01-01", [{ ...fact, independent: true }], "Orbit"),
  ).toBe("contradicted");
});

test("heading prices retain the named plan and a conditional price supplies no evidence", () => {
  expect(
    claims("## Acme Pro\n- **Pricing:** $9/month\nIf Orbit costs $5/month."),
  ).toEqual([["Acme", "Pro", "price", "USD 9/month"]]);
  for (const value of ["$120 per year", "₹999/month"]) {
    expect(
      compareFact(price, "2026-01-01", [{ ...source, value }], "Acme"),
    ).toBe("unverified");
  }
});

test("product section headings distinguish brand labels, editing features and the customer's own product", () => {
  const text = [
    "## 1) Canva (AI + bulk workflow)",
    "**Best for:** Fast background removal, product enhancement, creating consistent listings  ",
    "- **Features:** Background remover (AI), one-click enhancements, templates for marketplaces",
    "- **Canva (Magic Edit / Background Remover / Photo Enhancer)** – Easy for quick cleanup, background change, and consistent backgrounds.",
    "**Tip** **Batch-friendly** **Remove Background** **Scale** **Acme AI Photo Editor**",
    "**Camera Raw** **Photoshop Generative Fill** **Acme Cloud**",
  ].join("\n");
  expect(discoverCompetitors(text, [], [customer]).map((c) => c.name)).toEqual([
    "Canva",
    "Acme Cloud",
  ]);
  const entities = [{ name: "Canva", aliases: [], exclusions: [] }];
  const extracted = extractClaims(text, extractMentions(text, entities));
  expect(extracted[0]).toMatchObject({
    company: "Canva",
    plan: "",
    attribute: "background removal",
    value: "yes",
  });
});
