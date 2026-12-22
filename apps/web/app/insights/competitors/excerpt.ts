export function displayExcerpt(text: string) {
  return text
    .replace(/!?\[([^\]\n]+)\]\(https?:\/\/[^\s)]*\)/gi, "$1")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]{0,3}[-*+][ \t]+/gm, "• ")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)([*_])([^*_\n]+)\2(?=\W|$)/g, "$1$3")
    .trim();
}
