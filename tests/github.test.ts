import { describe, expect, it, vi } from "vitest";
import { applyLabels, fetchOpenIssues, fetchRepoLabels } from "../src/github.js";

const asFetch = (f: unknown) => f as typeof fetch;
const call = (f: ReturnType<typeof vi.fn>, i = 0) => f.mock.calls[i] as unknown as [string, RequestInit & { headers: Record<string, string> }];

describe("github", () => {
  it("skips pull requests and respects the limit", async () => {
    const page = [
      { number: 1, title: "a", body: null, html_url: "u1", labels: [{ name: "bug" }] },
      { number: 2, title: "pr", body: null, html_url: "u2", labels: [], pull_request: {} },
      { number: 3, title: "c", body: "x", html_url: "u3", labels: [] },
    ];
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(page), { status: 200 }));
    const issues = await fetchOpenIssues("o/r", 2, undefined, asFetch(fetchFn));
    expect(issues.map((i) => i.number)).toEqual([1, 3]);
    expect(issues[0].labels).toEqual(["bug"]);
    expect(call(fetchFn)[1].headers.Authorization).toBeUndefined();
  });
  it("paginates while pages are full", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: "t", body: null, html_url: "u", labels: [] }));
    const rest = [{ number: 101, title: "t", body: null, html_url: "u", labels: [] }];
    const fetchFn = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("page=1") ? full : rest), { status: 200 }));
    const issues = await fetchOpenIssues("o/r", 150, undefined, asFetch(fetchFn));
    expect(issues).toHaveLength(101);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it("sends GITHUB_TOKEN on reads when provided", async () => {
    const fetchFn = vi.fn(async () => new Response("[]", { status: 200 }));
    await fetchOpenIssues("o/r", 5, "gh-token", asFetch(fetchFn));
    expect(call(fetchFn)[1].headers.Authorization).toBe("Bearer gh-token");
  });
  it("reports GitHub errors", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }));
    await expect(fetchOpenIssues("o/missing", 5, undefined, asFetch(fetchFn))).rejects.toThrow("GitHub API 404 while fetching issues for o/missing: Not Found");
  });
  it("lists repository labels", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([{ name: "bug" }, { name: "docs" }]), { status: 200 }));
    expect(await fetchRepoLabels("o/r", "t", asFetch(fetchFn))).toEqual(["bug", "docs"]);
  });
  it("posts labels with the token", async () => {
    const fetchFn = vi.fn(async () => new Response("[]", { status: 200 }));
    await applyLabels("o/r", 7, ["bug"], "gh-token", asFetch(fetchFn));
    const [url, init] = call(fetchFn);
    expect(url).toBe("https://api.github.com/repos/o/r/issues/7/labels");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer gh-token");
    expect(JSON.parse(init.body as string)).toEqual({ labels: ["bug"] });
  });
  it("reports label write errors", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 }));
    await expect(applyLabels("o/r", 7, ["bug"], "t", asFetch(fetchFn))).rejects.toThrow("GitHub API 403 while labeling issue #7");
  });
});
