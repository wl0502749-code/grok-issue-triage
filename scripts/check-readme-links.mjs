// Fails if a relative file linked or embedded from README.md does not exist.
import { existsSync, readFileSync } from "node:fs";

const readme = readFileSync("README.md", "utf8");
const targets = new Set();
for (const m of readme.matchAll(/\]\(([^)\s]+)\)/g)) targets.add(m[1]);
for (const m of readme.matchAll(/(?:src|href)="([^"]+)"/g)) targets.add(m[1]);

const missing = [...targets]
  .filter((t) => !/^(https?:|mailto:|#)/.test(t))
  .map((t) => t.split("#")[0])
  .filter((t) => t && !existsSync(t));

if (missing.length) {
  console.error("README.md links to missing files:\n" + missing.map((m) => "  " + m).join("\n"));
  process.exit(1);
}
console.log(`README.md: all ${targets.size} link target(s) checked.`);
