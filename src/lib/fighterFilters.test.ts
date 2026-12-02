import { describe, expect, it } from "vitest";
import { DEFAULT_FILTERS, filtersFrom, pageQuery } from "./fighterFilters";

const params = (qs: string) => new URLSearchParams(qs);

describe("filtersFrom", () => {
  it("reads every known sort", () => {
    for (const sort of ["name", "record", "winpct", "recent"]) {
      expect(filtersFrom(params(`sort=${sort}`)).sort).toBe(sort);
    }
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "bogus"])(
    "falls back to the default sort for sort=%s",
    (sort) => {
      const f = filtersFrom(params(`sort=${sort}`));
      expect(f.sort).toBe(DEFAULT_FILTERS.sort);
      expect(pageQuery(f)).toBe("");
    }
  );

  it("accepts only scope=all besides the default", () => {
    expect(filtersFrom(params("scope=all")).scope).toBe("all");
    expect(filtersFrom(params("scope=constructor")).scope).toBe("upcoming");
  });
});
