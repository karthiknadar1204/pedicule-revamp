import { expect, test } from "bun:test";
import { estimatedSpecificity, shareOfVoice } from "./breakdowns";
import { extractMentions } from "./mentions";

const brand = "Magnify";
const name = "Photoroom";
const results = [
  {
    name,
    mentioned: true,
    cited: false,
    hasDomains: false,
    rank: null,
    excerpt: null,
    url: null,
  },
];
function answer(text: string) {
  const entities = [brand, name].map((name) => ({
    name,
    aliases: [],
    exclusions: [],
  }));
  return { brand, results, mentions: extractMentions(text, entities) };
}
test("share counts every name, prominence and judgments count once per mentioned answer", () => {
  const first = "Magnify or Photoroom. Photoroom works.";
  const other = "Try Photoroom.";
  const view = shareOfVoice(
    [
      {
        ...answer(first),
        assessments: [{ name, tone: "positive", recommended: true }],
      },
      answer(other),
      answer("Use a camera."),
    ],
    brand,
  );
  expect(view.covered).toBe(2);
  expect(view.rows[0]).toMatchObject({ share: 0.25, average: 1, rate: null });
  expect(view.rows[1]).toMatchObject({
    share: 0.75,
    rate: 1,
    assessed: 1,
    answered: 2,
    tone: { positive: 1 },
  });
  expect(view.rows[1]?.average).toBeCloseTo(
    1 -
      (first.indexOf(name) / first.length +
        other.indexOf(name) / other.length) /
        2,
  );
});
test("an assessment can establish tone without confirming a recommendation", () => {
  const response = answer("Photoroom is useful.");
  const view = shareOfVoice(
    [
      {
        ...response,
        assessments: [{ name, tone: "positive", recommended: null }],
      },
    ],
    brand,
  );
  expect(view.rows[1]).toMatchObject({
    reviewed: 1,
    assessed: 0,
    rate: null,
    tone: { positive: 1 },
  });
});
test("no evidence and no mentions stay distinct", () => {
  const absent = shareOfVoice([answer("Use Photoroom.")], brand);
  expect(absent.signal).toBe("Competitors only");
  expect(absent.rows[0]).toMatchObject({ share: 0, average: null });
  expect(
    shareOfVoice([answer("Use a camera.")], brand).rows[0]?.share,
  ).toBeNull();
  expect(shareOfVoice([], brand).interval).toBeNull();
});
test("unlabeled questions use the displayed rules for estimated specificity", () => {
  expect(estimatedSpecificity("Which photo editor is best?")).toBe("general");
  expect(estimatedSpecificity("Which photo editor is best for students?")).toBe(
    "mid",
  );
  expect(
    estimatedSpecificity("Which photo editor works for students without WiFi?"),
  ).toBe("niche");
});
