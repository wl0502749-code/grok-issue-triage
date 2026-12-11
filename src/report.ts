import type { FailedIssue, ReportMeta, TriageResult } from "./types.js";

export interface Report {
  repo: string;
  meta: ReportMeta;
  results: TriageResult[];
  failed: FailedIssue[];
}

export function renderJson(report: Report): string {
  return JSON.stringify({
    repo: report.repo,
    model: report.meta.model,
    generated_at: report.meta.generated_at,
    usage: report.meta.usage,
    results: report.results,
    failed: report.failed,
  }, null, 2) + "\n";
}

// Escape characters that would break a Markdown table cell, render raw HTML, or mention GitHub users.
export function cell(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .replace(/</g, "&lt;")
    .replace(/(^|[^\w`])@(?=[\w-])/g, "$1@\u200b")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function typeCell(r: TriageResult): string {
  if (r.type !== "duplicate") return r.type;
  return r.duplicate_of !== null ? `duplicate of #${r.duplicate_of}` : "duplicate (no match found)";
}

export function renderMarkdown(report: Report): string {
  const { results, failed, meta } = report;
  const lines = [
    `# Issue Triage: ${report.repo}`,
    "",
    `${results.length} open issue(s) triaged${failed.length ? `, ${failed.length} failed` : ""}. Model: \`${meta.model}\`. Generated: ${meta.generated_at}.`,
    "",
  ];
  if (results.length) {
    lines.push("| Issue | Type | Priority | Suggested labels | Existing labels to add | Summary | Reason |", "|---|---|---|---|---|---|---|");
    for (const r of results) {
      lines.push(`| [#${r.number}](${r.url}) ${cell(r.title)} | ${typeCell(r)} | ${r.priority} | ${cell(r.labels.join(", "))} | ${cell(r.applicable_labels.join(", "))} | ${cell(r.summary)} | ${cell(r.reason)} |`);
    }
    lines.push("");
  }
  if (failed.length) {
    lines.push("## Failed issues", "");
    for (const f of failed) lines.push(`- [#${f.number}](${f.url}) ${cell(f.title)}: ${cell(f.error)}`);
    lines.push("");
  }
  lines.push(`Tokens used: ${meta.usage.input_tokens} input, ${meta.usage.output_tokens} output, ${meta.usage.total_tokens} total.`);
  return lines.join("\n") + "\n";
}
