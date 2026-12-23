const stop = new Set(
  "a about an and are as at be best better by can choice could create creating did do does for from get good have help how i in into is it look make me my of on online or powered should that the their this to tools tool top turn using what when where which who why will with without you your".split(
    " ",
  ),
);

export function normalizeTopic(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function topicTerms(text: string) {
  return normalizeTopic(
    text.replace(/(?:https?:\/\/)?\b[\w-]+(?:\.[\w-]+)+\S*/g, " "),
  )
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 1 && !stop.has(term))
    .map((term) =>
      term
        .replace(/^([a-z]{3,}[^s])s$/, "$1")
        .replace(/^(?:editing|editor)$/, "edit")
        .replace(/^(?:removal|remover|removing)$/, "remove")
        .replace(/^image$/, "photo")
        .replace(/^(?:tutorial|walkthrough)$/, "guide")
        .replace(/^bulk$/, "batch"),
    );
}
