import { applyLabels, fetchOpenIssues, fetchRepoLabels } from "./github.js";
import { triageIssue } from "./grok.js";
import { selectApplicableLabels } from "./labels.js";
import { renderJson, renderMarkdown, type Report } from "./report.js";
import type { Options } from "./args.js";
import type { FailedIssue, GitHubIssue, TokenUsage, TriageResult } from "./types.js";

export interface Deps {
  fetchFn?: typeof fetch;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  retryDelayMs?: number;
}

/** Run `worker` over `items` with at most `concurrency` in flight, keeping input order. */
export async function mapLimit<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return out;
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Exit codes: 0 = report produced (some issues may have failed; they are listed in the report),
 * 1 = usage/configuration error, GitHub fetch failure, every issue failed, or a label write failed.
 */
export async function run(opts: Options, deps: Deps = {}): Promise<number> {
  const fetchFn = deps.fetchFn ?? fetch;
  const stdout = deps.stdout ?? ((s) => process.stdout.write(s));
  const stderr = deps.stderr ?? ((s) => process.stderr.write(s));
  const env = deps.env ?? process.env;

  const apiKey = env.XAI_API_KEY;
  if (!apiKey) { stderr("Error: XAI_API_KEY is required\n"); return 1; }
  const token = env.GITHUB_TOKEN || undefined;
  if (opts.apply && opts.yes && !token) { stderr("Error: GITHUB_TOKEN is required for --apply --yes\n"); return 1; }

  let issues: GitHubIssue[];
  let repoLabels: string[];
  try {
    issues = await fetchOpenIssues(opts.repo, opts.limit, token, fetchFn);
    repoLabels = await fetchRepoLabels(opts.repo, token, fetchFn);
  } catch (err) {
    stderr(`Error: ${msg(err)}\n`);
    return 1;
  }

  const usage: TokenUsage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  const others = issues.map((i) => ({ number: i.number, title: i.title }));
  type Slot = { ok: TriageResult } | { fail: FailedIssue };
  const slots = await mapLimit<GitHubIssue, Slot>(issues, opts.concurrency, async (issue) => {
    try {
      const { result, usage: u } = await triageIssue(issue, { others, repoLabels }, { apiKey, model: opts.model, retryDelayMs: deps.retryDelayMs }, fetchFn);
      usage.input_tokens += u.input_tokens;
      usage.output_tokens += u.output_tokens;
      usage.total_tokens += u.total_tokens;
      result.applicable_labels = selectApplicableLabels(result.labels, repoLabels, issue.labels);
      return { ok: result };
    } catch (err) {
      return { fail: { number: issue.number, title: issue.title, url: issue.html_url, error: msg(err) } };
    }
  });
  const results = slots.flatMap((s) => ("ok" in s ? [s.ok] : []));
  const failed = slots.flatMap((s) => ("fail" in s ? [s.fail] : []));

  const report: Report = {
    repo: opts.repo,
    meta: { model: opts.model, generated_at: (deps.now ?? (() => new Date()))().toISOString(), usage },
    results,
    failed,
  };
  stdout(opts.format === "json" ? renderJson(report) : renderMarkdown(report));

  let exitCode = issues.length > 0 && results.length === 0 ? 1 : 0;
  if (exitCode) stderr(`Error: all ${issues.length} issue(s) failed to triage\n`);

  if (opts.apply) {
    const plan = results.filter((r) => r.applicable_labels.length > 0);
    const write = opts.yes && !!token;
    stderr(`\n${write ? "Applying" : "Dry run: would add"} labels on ${plan.length} issue(s). Only labels that already exist in ${opts.repo} are used; no labels are created.\n`);
    for (const r of plan) {
      if (!write) { stderr(`  #${r.number}: +${r.applicable_labels.join(", +")}\n`); continue; }
      try {
        await applyLabels(opts.repo, r.number, r.applicable_labels, token!, fetchFn);
        stderr(`  #${r.number}: added ${r.applicable_labels.join(", ")}\n`);
      } catch (err) {
        stderr(`  #${r.number}: failed: ${msg(err)}\n`);
        exitCode = 1;
      }
    }
    if (!write && plan.length) stderr("Re-run with --apply --yes to add them.\n");
  }
  return exitCode;
}
