/**
 * The PAGE's query string. Inside the geometry worker `location` is the worker
 * script's URL, so the client hands the page's search over as __PAGE_SEARCH__
 * before any flag-reading module is imported there.
 */
export function pageSearch(): string {
  const g = globalThis as { __PAGE_SEARCH__?: string };
  if (g.__PAGE_SEARCH__ != null) return g.__PAGE_SEARCH__;
  return typeof location !== "undefined" ? location.search : "";
}
