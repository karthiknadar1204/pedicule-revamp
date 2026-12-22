const premiumOperator =
  /(?:(?:all)?in(?:anchor|text|title|url)|cache|define|definition|filetype|id|info|link|site)\s*:/i;

export function collectionEligible(
  targetId: string,
  question: string,
): boolean {
  if (!question.trim()) return false;
  switch (targetId) {
    case "app":
    case "gemini-app":
      return question.length <= 2000;
    case "google-mode":
      return question.length <= 700;
    case "google-overview":
      return (
        question.length <= 700 &&
        !premiumOperator.test(question.normalize("NFKC"))
      );
    default:
      return false;
  }
}
