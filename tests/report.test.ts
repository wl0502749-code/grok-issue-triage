import { describe, expect, it } from "vitest";
import { cell, renderJson, renderMarkdown, type Report } from "../src/report.js";

const report: Report = {
  repo: "o/r",
  meta: { model: "grok-4.7", generated_at: "2026-12-11T00:00:00.000Z", usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } },
  results: [{ number: 1, title: "Crash | <b>boom</b> @alice", url: "https://example.com/1", type: "bug", duplicate_of: null, labels: ["bug"], applicable_labels: ["bug"], priority: "P0", summary: "It crashes.", reason: "Blocks startup." }],
  failed: [{ number: 2, title: "Other", url: "https://example.com/2", error: "xAI API error 500" }],
};

describe("report", () => {
  it("renders markdown with failures and usage", () => {
    const md = renderMarkdown(report);
    expect(md).toContain("# Issue Triage: o/r");
    expect(md).toContain("1 open issue(s) triaged, 1 failed");
    expect(md).toContain("## Failed issues");
    expect(md).toContain("Tokens used: 1 input, 2 output, 3 total.");
  });
  it("escapes pipes, HTML and mentions", () => {
    const c = cell(report.results[0].title);
    expect(c).toContain("\\|");
    expect(c).toContain("&lt;b>");
    expect(c).toContain("@\u200balice");
    expect(cell("me@example.com")).toBe("me@example.com");
  });
  it("renders json", () => {
    const j = JSON.parse(renderJson(report));
    expect(j.results[0].priority).toBe("P0");
    expect(j.failed[0].number).toBe(2);
  });
});
