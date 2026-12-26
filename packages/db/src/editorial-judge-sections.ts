import type { ArticleDraft } from "@repo/contracts";

export function sectionBlocks(markdown: string) {
  const prose = markdown.replace(
    /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm,
    (s) => s.replace(/[^\n]/g, " "),
  );
  const anchors = [...prose.matchAll(/^##[ \t]+([^\n]+)$/gm)];
  const title = markdown.match(/^# [^\n]*/)?.[0] ?? "";
  return [
    { start: 0, heading: "", line: title },
    ...anchors.map((a) => ({
      start: a.index,
      heading: a[1]!.trim(),
      line: a[0],
    })),
  ].map((section, i, all) => {
    const end = all[i + 1]?.start ?? markdown.length;
    const body = markdown.slice(section.start + section.line.length, end);
    return { ...section, end, text: body.trim(), id: "section_" + i };
  });
}

export function syncFaq(draft: ArticleDraft, markdown: string): ArticleDraft {
  if (!draft.faqHeading && !draft.faq.length) return { ...draft, markdown };
  const last = sectionBlocks(markdown).at(-1)!;
  if (!last.heading) return { ...draft, markdown, faqHeading: null, faq: [] };
  const faq = [
    ...last.text.matchAll(
      /^(?:\*\*([^*\n]+)\*\*|###[ \t]+([^\n]+))[ \t]*\n+([\s\S]+?)(?=\n(?:\*\*[^*\n]+\*\*|###[ \t]+[^\n]+)[ \t]*\n|(?![\s\S]))/gm,
    ),
  ].map((m) => ({ question: (m[1] ?? m[2]!).trim(), answer: m[3]!.trim() }));
  const matches =
    last.heading === draft.faqHeading ||
    faq.some((q) => draft.faq.some((old) => old.question === q.question));
  if (!matches || !faq.length)
    return { ...draft, markdown, faqHeading: null, faq: [] };
  return { ...draft, markdown, faqHeading: last.heading, faq };
}
