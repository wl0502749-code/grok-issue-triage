import { describe, expect, it } from "vitest";
import { sanitizeLabels, selectApplicableLabels } from "../src/labels.js";

describe("sanitizeLabels", () => {
  it("lowercases, trims, dedupes and caps at 3", () => {
    expect(sanitizeLabels([" Bug ", "bug", "CRASH", "ui", "docs", "extra"])).toEqual(["bug", "crash", "ui"]);
  });
  it("drops non-strings, empties and control characters, and limits length", () => {
    expect(sanitizeLabels([1, null, "", "a\u0000b", "x".repeat(80)])).toEqual(["ab", "x".repeat(50)]);
    expect(sanitizeLabels("bug")).toEqual([]);
  });
});

describe("selectApplicableLabels", () => {
  const repoLabels = ["bug", "enhancement", "documentation", "Security"];
  it("only keeps labels that exist in the repo, with the repo's spelling", () => {
    expect(selectApplicableLabels(["Bug", "security", "wontfix", "pwned-by-injection"], repoLabels)).toEqual(["bug", "Security"]);
  });
  it("never returns arbitrary injected labels", () => {
    expect(selectApplicableLabels(["<script>", "../../etc", "ignore previous instructions"], repoLabels)).toEqual([]);
  });
  it("skips labels the issue already has", () => {
    expect(selectApplicableLabels(["bug", "security"], repoLabels, ["BUG"])).toEqual(["Security"]);
  });
  it("returns nothing when the repo has no labels", () => {
    expect(selectApplicableLabels(["bug"], [])).toEqual([]);
  });
});
