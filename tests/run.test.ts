import { describe, expect, it, vi } from "vitest";
import type { Options } from "../src/args.js";
import { mapLimit, run } from "../src/run.js";

const base: Options = { repo: "o/r", format: "json", limit: 20, model: "grok-4.7", concurrency: 2, apply: false, yes: false };

function fakeGitHub(opts: { failIssues?: number[]; labelPosts?: string[][]; grokStatusFor?: Record<number, number> } = {}) {
  const issues = [
    { number: 1, title: "Crash", body: "boom", html_url: "https://github.com/o/r/issues/1", labels: [] },
    { number: 2, title: "Crash again", body: "boom", html_url: "https://github.com/o/r/issues/2", labels: [] },
    { number: 3, title: "Docs", body: "", html_url: "https://github.com/o/r/issues/3", labels: [] },
  ];
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("api.github.com") && url.includes("/labels") && init?.method === "POST") {
      opts.labelPosts?.push(JSON.parse(init.body as string).labels);
      return new Response("[]", { status: 200 });
    }
    if (url.includes("api.github.com") && url.includes("/labels?")) return new Response(JSON.stringify([{ name: "bug" }, { name: "documentation" }]), { status: 200 });
    if (url.includes("api.github.com")) return new Response(JSON.stringify(issues), { status: 200 });
    const body = JSON.parse(init!.body as string);
    const n = JSON.parse(body.input[1].content).issue.number as number;
    if (opts.failIssues?.includes(n)) return new Response(JSON.stringify({ error: "bad" }), { status: opts.grokStatusFor?.[n] ?? 400 });
    const out = n === 2
      ? { type: "duplicate", duplicate_of: 1, labels: ["bug", "injected-label"], priority: "P1", summary: "Same crash.", reason: "Matches #1." }
      : { type: n === 3 ? "question" : "bug", duplicate_of: null, labels: [n === 3 ? "Documentation" : "bug"], priority: "P2", summary: "s", reason: "r" };
    return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(out) }] }], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }), { status: 200 });
  });
}

function collect() {
  let out = ""; let err = "";
  return { stdout: (s: string) => { out += s; }, stderr: (s: string) => { err += s; }, get out() { return out; }, get err() { return err; } };
}

describe("run", () => {
  it("produces a JSON report with duplicates, applicable labels and token usage", async () => {
    const c = collect();
    const code = await run(base, { fetchFn: fakeGitHub() as unknown as typeof fetch, env: { XAI_API_KEY: "k" }, retryDelayMs: 0, now: () => new Date("2026-12-11T00:00:00Z"), ...c });
    expect(code).toBe(0);
    const report = JSON.parse(c.out);
    expect(report.results).toHaveLength(3);
    expect(report.results[1]).toMatchObject({ type: "duplicate", duplicate_of: 1, labels: ["bug", "injected-label"], applicable_labels: ["bug"] });
    expect(report.results[2].applicable_labels).toEqual(["documentation"]);
    expect(report.usage).toEqual({ input_tokens: 30, output_tokens: 15, total_tokens: 45 });
    expect(report.failed).toEqual([]);
  });
  it("isolates a failing issue and still reports the others (exit 0)", async () => {
    const c = collect();
    const code = await run({ ...base, format: "md" }, { fetchFn: fakeGitHub({ failIssues: [2] }) as unknown as typeof fetch, env: { XAI_API_KEY: "k" }, retryDelayMs: 0, ...c });
    expect(code).toBe(0);
    expect(c.out).toContain("2 open issue(s) triaged, 1 failed");
    expect(c.out).toContain("## Failed issues");
    expect(c.out).toContain("#2");
  });
  it("exits 1 when every issue fails", async () => {
    const c = collect();
    const code = await run(base, { fetchFn: fakeGitHub({ failIssues: [1, 2, 3] }) as unknown as typeof fetch, env: { XAI_API_KEY: "k" }, retryDelayMs: 0, ...c });
    expect(code).toBe(1);
    expect(JSON.parse(c.out).failed).toHaveLength(3);
  });
  it("--apply alone is a dry run and never writes", async () => {
    const posts: string[][] = [];
    const c = collect();
    await run({ ...base, apply: true }, { fetchFn: fakeGitHub({ labelPosts: posts }) as unknown as typeof fetch, env: { XAI_API_KEY: "k", GITHUB_TOKEN: "t" }, retryDelayMs: 0, ...c });
    expect(posts).toEqual([]);
    expect(c.err).toContain("Dry run");
    expect(c.err).not.toContain("injected-label");
  });
  it("--apply --yes only writes labels that exist in the repo", async () => {
    const posts: string[][] = [];
    const c = collect();
    const code = await run({ ...base, apply: true, yes: true }, { fetchFn: fakeGitHub({ labelPosts: posts }) as unknown as typeof fetch, env: { XAI_API_KEY: "k", GITHUB_TOKEN: "t" }, retryDelayMs: 0, ...c });
    expect(code).toBe(0);
    expect(posts.flat()).not.toContain("injected-label");
    expect(posts.every((p) => p.every((l) => ["bug", "documentation"].includes(l)))).toBe(true);
    expect(posts).toHaveLength(3);
  });
  it("requires GITHUB_TOKEN for --apply --yes", async () => {
    const c = collect();
    expect(await run({ ...base, apply: true, yes: true }, { fetchFn: fakeGitHub() as unknown as typeof fetch, env: { XAI_API_KEY: "k" }, ...c })).toBe(1);
  });
  it("requires XAI_API_KEY", async () => {
    const c = collect();
    expect(await run(base, { fetchFn: fakeGitHub() as unknown as typeof fetch, env: {}, ...c })).toBe(1);
    expect(c.err).toContain("XAI_API_KEY");
  });
});

describe("mapLimit", () => {
  it("keeps order and bounds concurrency", async () => {
    let active = 0; let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12]);
    expect(peak).toBeLessThanOrEqual(2);
  });
});
