export const DEFAULT_MODEL = "grok-4.7";
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 200;
export const DEFAULT_CONCURRENCY = 4;
export const MAX_CONCURRENCY = 8;

export interface Options {
  repo: string;
  format: "md" | "json";
  limit: number;
  model: string;
  concurrency: number;
  apply: boolean;
  yes: boolean;
}

export type ParseResult =
  | { kind: "help" }
  | { kind: "error"; message: string }
  | { kind: "ok"; options: Options };

export const USAGE = `grok-issue-triage - triage open GitHub issues with Grok

Usage:
  grok-issue-triage --repo owner/name [options]
  npm start -- --repo owner/name [options]

Options:
  --repo owner/name     Repository to triage (required)
  --format md|json      Report format (default: md)
  --limit N             Maximum number of issues, 1-${MAX_LIMIT} (default: ${DEFAULT_LIMIT})
  --model name          Grok model (default: ${DEFAULT_MODEL}, or GROK_MODEL)
  --concurrency N       Parallel Grok requests, 1-${MAX_CONCURRENCY} (default: ${DEFAULT_CONCURRENCY})
  --apply               Show which existing labels would be added (dry run)
  --yes                 Together with --apply, actually add the labels (requires GITHUB_TOKEN)
  -h, --help            Show this help

Environment:
  XAI_API_KEY           xAI API key (required)
  GITHUB_TOKEN          Optional for reading (higher rate limit, private repos); required for --apply --yes
  GROK_MODEL            Default model when --model is not given
`;

const VALUE_FLAGS = new Set(["--repo", "--format", "--limit", "--model", "--concurrency"]);
const BOOL_FLAGS = new Set(["--apply", "--yes"]);
const REPO_PART = /^[A-Za-z0-9_.-]+$/;

export function parseArgs(argv: string[], env: Record<string, string | undefined> = process.env): ParseResult {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    let name = argv[i];
    let inline: string | undefined;
    const eq = name.indexOf("=");
    if (name.startsWith("--") && eq > 2) { inline = name.slice(eq + 1); name = name.slice(0, eq); }
    if (name === "--help" || name === "-h") return { kind: "help" };
    if (BOOL_FLAGS.has(name)) {
      if (inline !== undefined) return { kind: "error", message: `${name} does not take a value` };
      flags.add(name);
      continue;
    }
    if (!VALUE_FLAGS.has(name)) return { kind: "error", message: `Unknown argument: ${argv[i]}` };
    let value = inline;
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) return { kind: "error", message: `${name} requires a value` };
      value = next;
      i++;
    }
    if (values.has(name)) return { kind: "error", message: `${name} was given more than once` };
    values.set(name, value);
  }

  const repo = values.get("--repo");
  if (!repo) return { kind: "error", message: "--repo is required (format: owner/name)" };
  const parts = repo.split("/");
  if (parts.length !== 2 || !parts.every((p) => REPO_PART.test(p) && p !== "." && p !== "..")) {
    return { kind: "error", message: `Invalid --repo "${repo}": expected owner/name` };
  }

  const format = values.get("--format") ?? "md";
  if (format !== "md" && format !== "json") return { kind: "error", message: `Invalid --format "${format}": expected md or json` };

  const limit = parseBoundedInt(values.get("--limit"), DEFAULT_LIMIT, MAX_LIMIT);
  if (limit === undefined) return { kind: "error", message: `Invalid --limit "${values.get("--limit")}": expected an integer from 1 to ${MAX_LIMIT}` };

  const concurrency = parseBoundedInt(values.get("--concurrency"), DEFAULT_CONCURRENCY, MAX_CONCURRENCY);
  if (concurrency === undefined) return { kind: "error", message: `Invalid --concurrency "${values.get("--concurrency")}": expected an integer from 1 to ${MAX_CONCURRENCY}` };

  const model = (values.get("--model") ?? env.GROK_MODEL?.trim()) || DEFAULT_MODEL;
  if (!model.trim()) return { kind: "error", message: "--model must not be empty" };

  const apply = flags.has("--apply");
  const yes = flags.has("--yes");
  if (yes && !apply) return { kind: "error", message: "--yes only makes sense together with --apply" };

  return { kind: "ok", options: { repo, format, limit, model: model.trim(), concurrency, apply, yes } };
}

function parseBoundedInt(raw: string | undefined, fallback: number, max: number): number | undefined {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : undefined;
}
