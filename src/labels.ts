export const MAX_LABELS = 3;
export const MAX_LABEL_LENGTH = 50;

/** Clean model-suggested labels: strings only, trimmed, lowercased, no control characters, bounded length and count. */
export function sanitizeLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const label = item.replace(/[\u0000-\u001f\u007f]/g, "").trim().toLowerCase().slice(0, MAX_LABEL_LENGTH).trim();
    if (!label || out.includes(label)) continue;
    out.push(label);
    if (out.length >= MAX_LABELS) break;
  }
  return out;
}

/**
 * Keep only suggested labels that already exist in the repository (case-insensitive),
 * returned with the repository's own spelling. Labels are never created.
 */
export function selectApplicableLabels(suggested: string[], repoLabels: string[], existingOnIssue: string[] = []): string[] {
  const byLower = new Map(repoLabels.map((l) => [l.toLowerCase(), l]));
  const already = new Set(existingOnIssue.map((l) => l.toLowerCase()));
  const out: string[] = [];
  for (const s of sanitizeLabels(suggested)) {
    const match = byLower.get(s);
    if (match && !already.has(s) && !out.includes(match)) out.push(match);
  }
  return out.slice(0, MAX_LABELS);
}
