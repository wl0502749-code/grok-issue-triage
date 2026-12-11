import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LABELS, sanitizeLabels } from "./labels.js";
import type { GitHubIssue, IssueType, Priority, TokenUsage, TriageResult } from "./types.js";

export const RESPONSES_URL = "https://api.x.ai/v1/responses";
export const REQUEST_TIMEOUT_MS = 120_000;
export const MAX_BODY_CHARS = 8000;
export const MAX_RETRIES = 2;

export const TRIAGE_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", enum: ["bug", "feature", "question", "duplicate"] },
    duplicate_of: { type: ["integer", "null"] },
    labels: { type: "array", items: { type: "string", maxLength: 50 }, maxItems: MAX_LABELS },
    priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
    summary: { type: "string" },
    reason: { type: "string" },
  },
  required: ["type", "duplicate_of", "labels", "priority", "summary", "reason"],
  additionalProperties: false,
} as const;

// prompts/triage.md is the single source of truth for the system prompt.
// From src/ (tests) or dist/ (build) the package root is one level up.
export const PROMPT_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts", "triage.md");

let cachedPrompt: string | undefined;
export function loadTriagePrompt(): string {
  cachedPrompt ??= readFileSync(PROMPT_PATH, "utf8").trim();
  return cachedPrompt;
}

const TYPES = new Set(["bug", "feature", "question", "duplicate"]);
const PRIORITIES = new Set(["P0", "P1", "P2", "P3"]);

export interface TriageContext {
  /** Other open issues fetched in this run, used for duplicate detection. */
  others: Array<Pick<GitHubIssue, "number" | "title">>;
  repoLabels: string[];
}

export interface GrokOptions {
  apiKey: string;
  model: string;
  /** Base delay for retry backoff in ms (tests can set 0). */
  retryDelayMs?: number;
}

export interface TriageOutcome { result: TriageResult; usage: TokenUsage }

export function truncateBody(body: string | null): string {
  const text = body ?? "";
  return text.length > MAX_BODY_CHARS ? text.slice(0, MAX_BODY_CHARS) + "\n[truncated]" : text;
}

/** The issue is passed as JSON data, not spliced into prose, so its boundaries are explicit. */
export function buildUserMessage(issue: GitHubIssue, ctx: TriageContext): string {
  return JSON.stringify({
    issue: { number: issue.number, title: issue.title, body: truncateBody(issue.body), labels: issue.labels },
    other_open_issues: ctx.others.filter((o) => o.number !== issue.number).map((o) => ({ number: o.number, title: o.title.slice(0, 200) })),
    repository_labels: ctx.repoLabels,
  }, null, 1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function errorDetail(res: Response, apiKey: string): Promise<string> {
  let text = "";
  try { text = await res.text(); } catch { return ""; }
  try {
    const j = JSON.parse(text) as { error?: string | { message?: string }; message?: string };
    text = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? text;
  } catch { /* plain text */ }
  if (apiKey) text = text.split(apiKey).join("[redacted]");
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

interface ResponsesReply {
  status?: string;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
  error?: { message?: string } | string | null;
}

export function extractOutputText(data: ResponsesReply): string | undefined {
  for (const item of data.output ?? []) {
    if (item.type !== "message") continue;
    for (const c of item.content ?? []) if (c.type === "output_text" && typeof c.text === "string") return c.text;
  }
  return undefined;
}

async function callGrok(body: unknown, issue: GitHubIssue, opts: GrokOptions, fetchFn: typeof fetch): Promise<ResponsesReply> {
  const base = opts.retryDelayMs ?? 1000;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(RESPONSES_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (attempt < MAX_RETRIES && !(err instanceof Error && err.name === "TimeoutError")) { await sleep(base * 2 ** attempt); continue; }
      throw new Error(`xAI API request failed for issue #${issue.number}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.ok) return (await res.json()) as ResponsesReply;
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < MAX_RETRIES) { await sleep(base * 2 ** attempt); continue; }
    const detail = await errorDetail(res, opts.apiKey);
    throw new Error(`xAI API error ${res.status} for issue #${issue.number}${detail ? `: ${detail}` : ""}`);
  }
}

export async function triageIssue(issue: GitHubIssue, ctx: TriageContext, opts: GrokOptions, fetchFn: typeof fetch = fetch): Promise<TriageOutcome> {
  const data = await callGrok({
    model: opts.model,
    input: [
      { role: "system", content: loadTriagePrompt() },
      { role: "user", content: buildUserMessage(issue, ctx) },
    ],
    text: { format: { type: "json_schema", name: "triage", schema: TRIAGE_SCHEMA } },
    store: false,
  }, issue, opts, fetchFn);

  const content = extractOutputText(data);
  if (!content) throw new Error(`xAI API returned no content for issue #${issue.number}`);
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(content) as Record<string, unknown>; }
  catch { throw new Error(`xAI API returned invalid JSON for issue #${issue.number}`); }
  if (!parsed || typeof parsed !== "object" || !TYPES.has(parsed.type as string) || !PRIORITIES.has(parsed.priority as string)
      || !Array.isArray(parsed.labels) || typeof parsed.summary !== "string") {
    throw new Error(`xAI API returned an unexpected triage result for issue #${issue.number}`);
  }

  // A duplicate must point at another issue that was actually provided as context.
  let type = parsed.type as IssueType;
  let duplicate_of: number | null = null;
  if (type === "duplicate") {
    const cand = parsed.duplicate_of;
    if (typeof cand === "number" && cand !== issue.number && ctx.others.some((o) => o.number === cand)) duplicate_of = cand;
  }

  const usage: TokenUsage = {
    input_tokens: data.usage?.input_tokens ?? 0,
    output_tokens: data.usage?.output_tokens ?? 0,
    total_tokens: data.usage?.total_tokens ?? (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
  };
  return {
    result: {
      number: issue.number,
      title: issue.title,
      url: issue.html_url,
      type,
      duplicate_of,
      labels: sanitizeLabels(parsed.labels),
      applicable_labels: [],
      priority: parsed.priority as Priority,
      summary: parsed.summary,
      reason: typeof parsed.reason === "string" ? parsed.reason : "",
    },
    usage,
  };
}
