import type { GitHubIssue } from "./types.js";

export const API = "https://api.github.com";
export const REQUEST_TIMEOUT_MS = 60_000;

export function githubHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "grok-issue-triage" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function githubError(res: Response, what: string): Promise<Error> {
  let detail = "";
  try { detail = ((await res.json()) as { message?: string }).message ?? ""; } catch { /* ignore */ }
  const hint = (res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0"
    ? " (rate limit exceeded; set GITHUB_TOKEN for a higher limit, or try again later)" : "";
  return new Error(`GitHub API ${res.status} while ${what}${detail ? `: ${detail}` : ""}${hint}`);
}

/** Fetch up to `limit` open issues (pull requests are skipped). Uses `token` for auth when given. */
export async function fetchOpenIssues(repo: string, limit: number, token?: string, fetchFn: typeof fetch = fetch): Promise<GitHubIssue[]> {
  const issues: GitHubIssue[] = [];
  for (let page = 1; issues.length < limit; page++) {
    const res = await fetchFn(`${API}/repos/${repo}/issues?state=open&per_page=100&page=${page}`, {
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw await githubError(res, `fetching issues for ${repo}`);
    const data = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(data) || data.length === 0) break;
    for (const item of data) {
      if (item.pull_request) continue;
      issues.push({
        number: item.number as number,
        title: String(item.title ?? ""),
        body: (item.body as string | null) ?? null,
        html_url: String(item.html_url ?? ""),
        labels: ((item.labels as Array<string | { name?: string }>) ?? []).map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
      });
      if (issues.length >= limit) break;
    }
    if (data.length < 100) break;
  }
  return issues;
}

/** List the labels defined in the repository (paginated). */
export async function fetchRepoLabels(repo: string, token?: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const labels: string[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await fetchFn(`${API}/repos/${repo}/labels?per_page=100&page=${page}`, {
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw await githubError(res, `listing labels for ${repo}`);
    const data = (await res.json()) as Array<{ name?: string }>;
    if (!Array.isArray(data) || data.length === 0) break;
    for (const l of data) if (l.name) labels.push(l.name);
    if (data.length < 100) break;
  }
  return labels;
}

/** Add labels to an issue (existing labels are kept). Callers must only pass labels that already exist in the repo. */
export async function applyLabels(repo: string, issueNumber: number, labels: string[], token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const res = await fetchFn(`${API}/repos/${repo}/issues/${issueNumber}/labels`, {
    method: "POST",
    headers: { ...githubHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ labels }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await githubError(res, `labeling issue #${issueNumber}`);
}
