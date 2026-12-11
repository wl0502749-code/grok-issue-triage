import { describe, expect, it, vi } from "vitest";
import { buildUserMessage, loadTriagePrompt, RESPONSES_URL, triageIssue, truncateBody } from "../src/grok.js";

const issue = { number: 2, title: "Broken", body: "x", html_url: "https://example.com/2", labels: ["needs-triage"] };
const ctx = { others: [{ number: 1, title: "Also broken" }, { number: 2, title: "Broken" }], repoLabels: ["bug"] };
const opts = { apiKey: "test-key", model: "grok-4.7", retryDelayMs: 0 };
const ok = (obj: unknown) => ({ type: "bug", duplicate_of: null, labels: ["bug"], priority: "P1", summary: "Broken.", reason: "It fails.", ...(obj as object) });
const reply = (content: string | undefined, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({
    output: [{ type: "reasoning" }, { type: "message", role: "assistant", content: content === undefined ? [] : [{ type: "output_text", text: content }] }],
    usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
  }), { status }));
const asFetch = (f: unknown) => f as typeof fetch;
const sentBody = (f: ReturnType<typeof vi.fn>) => JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

describe("grok", () => {
  it("parses structured output from the Responses API", async () => {
    const fetchFn = reply(JSON.stringify(ok({})));
    const { result, usage } = await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    expect(result).toEqual({ number: 2, title: "Broken", url: "https://example.com/2", type: "bug", duplicate_of: null, labels: ["bug"], applicable_labels: [], priority: "P1", summary: "Broken.", reason: "It fails." });
    expect(usage).toEqual({ input_tokens: 100, output_tokens: 20, total_tokens: 120 });
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe(RESPONSES_URL);
  });
  it("sends the prompt from prompts/triage.md and a json_schema text.format", async () => {
    const fetchFn = reply(JSON.stringify(ok({})));
    await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    const body = sentBody(fetchFn);
    expect(body.input[0].content).toBe(loadTriagePrompt());
    expect(body.text.format).toMatchObject({ type: "json_schema", name: "triage" });
    expect(body.store).toBe(false);
  });
  it("passes the issue as JSON with other open issues for duplicate detection", async () => {
    const fetchFn = reply(JSON.stringify(ok({ type: "duplicate", duplicate_of: 1 })));
    const { result } = await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    const user = JSON.parse(sentBody(fetchFn).input[1].content);
    expect(user.issue).toMatchObject({ number: 2, title: "Broken", labels: ["needs-triage"] });
    expect(user.other_open_issues).toEqual([{ number: 1, title: "Also broken" }]);
    expect(user.repository_labels).toEqual(["bug"]);
    expect(result).toMatchObject({ type: "duplicate", duplicate_of: 1 });
  });
  it("drops a duplicate_of that is not one of the provided issues", async () => {
    const fetchFn = reply(JSON.stringify(ok({ type: "duplicate", duplicate_of: 999 })));
    const { result } = await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    expect(result).toMatchObject({ type: "duplicate", duplicate_of: null });
  });
  it("sanitizes labels from the model", async () => {
    const fetchFn = reply(JSON.stringify(ok({ labels: [" BUG", "bug", 5, "a", "b", "c"] })));
    const { result } = await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    expect(result.labels).toEqual(["bug", "a", "b"]);
  });
  it("fails clearly on invalid JSON", async () => {
    await expect(triageIssue(issue, ctx, opts, asFetch(reply("not json")))).rejects.toThrow("invalid JSON");
  });
  it("fails clearly on an unexpected result", async () => {
    await expect(triageIssue(issue, ctx, opts, asFetch(reply(JSON.stringify(ok({ type: "spam", priority: "P9" })))))).rejects.toThrow("unexpected triage result");
  });
  it("fails clearly when there is no output text", async () => {
    await expect(triageIssue(issue, ctx, opts, asFetch(reply(undefined)))).rejects.toThrow("no content");
  });
  it("includes the API error message but never the key", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: "Model not found; key test-key" }), { status: 400 }));
    await expect(triageIssue(issue, ctx, opts, asFetch(fetchFn))).rejects.toThrow(/xAI API error 400 for issue #2: Model not found; key \[redacted\]/);
    expect(fetchFn).toHaveBeenCalledOnce();
  });
  it("retries on 429 and then succeeds", async () => {
    const good = reply(JSON.stringify(ok({})));
    let calls = 0;
    const fetchFn = vi.fn(async (...a: unknown[]) => (++calls === 1 ? new Response("slow down", { status: 429 }) : (good as unknown as (...x: unknown[]) => Promise<Response>)(...a)));
    const { result } = await triageIssue(issue, ctx, opts, asFetch(fetchFn));
    expect(result.type).toBe("bug");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it("gives up after retries on persistent 5xx", async () => {
    const fetchFn = vi.fn(async () => new Response("oops", { status: 503 }));
    await expect(triageIssue(issue, ctx, opts, asFetch(fetchFn))).rejects.toThrow("xAI API error 503");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
  it("truncates long bodies", () => {
    const t = truncateBody("y".repeat(9000));
    expect(t.endsWith("[truncated]")).toBe(true);
    expect(t.length).toBeLessThan(8100);
    expect(JSON.parse(buildUserMessage({ ...issue, body: null }, ctx)).issue.body).toBe("");
  });
});
