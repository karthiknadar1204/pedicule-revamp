import type { Page } from "playwright-core";

export async function checkContents(page: Page, mobile: boolean) {
  return page.evaluate((small) => {
    const links = Array.from(
      document.querySelectorAll<HTMLAnchorElement>("a[href]"),
    ).filter(
      (link) =>
        link.pathname === location.pathname &&
        link.hash &&
        document.getElementById(decodeURIComponent(link.hash.slice(1))) &&
        link.getClientRects().length,
    );
    if (small) return !links.some((link) => link.closest("aside"));
    const headings = [...document.querySelectorAll("article h2")];
    if (
      !links.length ||
      !headings.length ||
      !headings.every((h) =>
        links.some((l) =>
          document
            .getElementById(decodeURIComponent(l.hash.slice(1)))
            ?.contains(h),
        ),
      )
    )
      return false;
    let rail: HTMLElement | null = links[0]!;
    while (rail && getComputedStyle(rail).position !== "sticky")
      rail = rail.parentElement;
    if (
      !rail ||
      (!rail.querySelector("a[href]:not([href^='#'])") &&
        !rail.closest("aside")?.querySelector("a[href]:not([href^='#'])"))
    )
      return false;
    const top = parseFloat(getComputedStyle(rail).top);
    if (!Number.isFinite(top)) return false;
    const start = Math.max(0, rail.getBoundingClientRect().top - top);
    const remaining =
      (rail.parentElement?.getBoundingClientRect().bottom ?? 0) -
      start -
      top -
      rail.offsetHeight;
    const available = Math.min(
      remaining,
      document.documentElement.scrollHeight - innerHeight - start,
    );
    if (available < 30)
      return (
        remaining > 0 &&
        document.documentElement.scrollHeight - innerHeight - start < 30
      );
    const pinned = rail;
    const move = (y: number) => {
      window.scrollTo({ top: y, behavior: "instant" });
      return pinned.getBoundingClientRect().top;
    };
    const first = move(start + 1);
    const second = move(start + Math.min(140, available - 1));
    move(0);
    return Math.abs(first - second) < 2 && Math.abs(second - top) < 2;
  }, mobile);
}
