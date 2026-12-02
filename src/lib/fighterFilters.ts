/**
 * URL state of the fighters page (/fighters): search text, weight class,
 * scope and sort, read from and written to the query string.
 */

export type Scope = "upcoming" | "all";
export type Sort = "name" | "record" | "winpct" | "recent";

export interface Filters {
  q: string;
  weightClass: string;
  scope: Scope;
  sort: Sort;
}

export const SORT_LABELS: Record<Sort, string> = {
  name: "NAME A-Z",
  record: "MOST WINS",
  winpct: "WIN %",
  recent: "LAST FOUGHT",
};
export const DEFAULT_FILTERS: Filters = { q: "", weightClass: "", scope: "upcoming", sort: "name" };
export const SEARCH_LIMIT = 200;
export const MAX_QUERY = 100;
export const MAX_WEIGHT_CLASS = 60;

/** Filters from the page URL; unknown or missing values fall back to the defaults. */
export function filtersFrom(params: { get(name: string): string | null }): Filters {
  const sort = params.get("sort");
  return {
    q: (params.get("q") ?? "").trim().slice(0, MAX_QUERY),
    weightClass: (params.get("weightClass") ?? "").trim().slice(0, MAX_WEIGHT_CLASS),
    scope: params.get("scope") === "all" ? "all" : "upcoming",
    sort: sort !== null && Object.hasOwn(SORT_LABELS, sort) ? (sort as Sort) : DEFAULT_FILTERS.sort,
  };
}

/** Query string for the page URL; defaults are left out. */
export function pageQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.weightClass) p.set("weightClass", f.weightClass);
  if (f.scope !== DEFAULT_FILTERS.scope) p.set("scope", f.scope);
  if (f.sort !== DEFAULT_FILTERS.sort) p.set("sort", f.sort);
  return p.toString();
}

/** Query string for GET /api/fighters/search. */
export function apiQuery(f: Filters): string {
  const p = new URLSearchParams({ scope: f.scope, sort: f.sort, limit: String(SEARCH_LIMIT) });
  if (f.q) p.set("q", f.q);
  if (f.weightClass) p.set("weightClass", f.weightClass);
  return p.toString();
}
