import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL, parseArgs } from "../src/args.js";

describe("parseArgs", () => {
  it("applies defaults", () => {
    expect(parseArgs(["--repo", "owner/name"], {})).toEqual({
      kind: "ok",
      options: { repo: "owner/name", format: "md", limit: 20, model: DEFAULT_MODEL, concurrency: 4, apply: false, yes: false },
    });
  });
  it("accepts --flag=value and GROK_MODEL", () => {
    const r = parseArgs(["--repo=o/r", "--format=json", "--limit=5", "--concurrency=2", "--apply", "--yes"], { GROK_MODEL: "grok-4.3" });
    expect(r).toEqual({ kind: "ok", options: { repo: "o/r", format: "json", limit: 5, model: "grok-4.3", concurrency: 2, apply: true, yes: true } });
  });
  it("treats an empty GROK_MODEL as unset", () => {
    expect(parseArgs(["--repo", "o/r"], { GROK_MODEL: "" })).toMatchObject({ kind: "ok", options: { model: DEFAULT_MODEL } });
  });
  it("returns help for --help and -h", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["--repo", "o/r", "-h"])).toEqual({ kind: "help" });
  });
  it("requires a valid --repo", () => {
    expect(parseArgs([])).toMatchObject({ kind: "error" });
    expect(parseArgs(["--repo", "noslash"])).toMatchObject({ kind: "error", message: expect.stringContaining("--repo") });
    expect(parseArgs(["--repo"])).toMatchObject({ kind: "error", message: "--repo requires a value" });
  });
  it.each(["../..", "./x", "o/..", "a/b/c", "o/"])("rejects path-like --repo %s", (bad) => {
    expect(parseArgs(["--repo", bad])).toMatchObject({ kind: "error", message: expect.stringContaining("--repo") });
  });
  it("rejects an invalid --format", () => {
    expect(parseArgs(["--repo", "o/r", "--format", "html"])).toMatchObject({ kind: "error", message: expect.stringContaining("--format") });
  });
  it.each(["0", "-3", "2.5", "abc", "1e3", "201"])("rejects --limit %s", (bad) => {
    expect(parseArgs(["--repo", "o/r", "--limit", bad])).toMatchObject({ kind: "error", message: expect.stringContaining("--limit") });
  });
  it("rejects an out-of-range --concurrency", () => {
    expect(parseArgs(["--repo", "o/r", "--concurrency", "9"])).toMatchObject({ kind: "error", message: expect.stringContaining("--concurrency") });
  });
  it("rejects --yes without --apply", () => {
    expect(parseArgs(["--repo", "o/r", "--yes"])).toMatchObject({ kind: "error", message: expect.stringContaining("--yes") });
  });
  it("rejects unknown arguments", () => {
    expect(parseArgs(["--repo", "o/r", "--wat"])).toMatchObject({ kind: "error", message: "Unknown argument: --wat" });
  });
});
