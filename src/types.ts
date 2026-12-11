export type IssueType = "bug" | "feature" | "question" | "duplicate";
export type Priority = "P0" | "P1" | "P2" | "P3";

export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  labels: string[];
  pull_request?: unknown;
}

export interface TokenUsage { input_tokens: number; output_tokens: number; total_tokens: number }

export interface TriageResult {
  number: number;
  title: string;
  url: string;
  type: IssueType;
  /** Number of the open issue this one duplicates, or null. Only set when type is "duplicate". */
  duplicate_of: number | null;
  /** Labels suggested by the model (sanitized, at most 3). Suggestions only; nothing is written without --apply --yes. */
  labels: string[];
  /** Suggested labels that already exist in the repository. Only these are ever applied. */
  applicable_labels: string[];
  priority: Priority;
  summary: string;
  reason: string;
}

export interface FailedIssue { number: number; title: string; url: string; error: string }

export interface ReportMeta {
  model: string;
  generated_at: string;
  usage: TokenUsage;
}
