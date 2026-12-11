#!/usr/bin/env node
import { parseArgs, USAGE } from "./args.js";
import { run } from "./run.js";

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.kind === "help") { console.log(USAGE); return; }
  if (parsed.kind === "error") { console.error(`Error: ${parsed.message}\n\nRun with --help for usage.`); process.exitCode = 1; return; }
  process.exitCode = await run(parsed.options);
}

main().catch((err) => { console.error(`Error: ${err instanceof Error ? err.message : String(err)}`); process.exitCode = 1; });
