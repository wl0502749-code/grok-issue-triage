# grok-issue-triage

Triage open GitHub issues with Grok: type, possible duplicates, labels, priority, and a one-sentence summary.

![CI](https://github.com/wl0502749-code/grok-issue-triage/actions/workflows/ci.yml/badge.svg) ![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

![Cover](docs/cover.png)

## What it does

`grok-issue-triage` is a command-line tool. Given a repository, it:

1. Fetches its open issues from the GitHub REST API (pull requests are skipped, results are paginated), along with the list of labels defined in the repository.
2. Sends each issue to [Grok](https://docs.x.ai/) through xAI's [Responses API](https://docs.x.ai/developers/model-capabilities/text/comparison) (`https://api.x.ai/v1/responses`), using JSON-schema structured output (`text.format`). Requests are sent with `store: false`.
3. Gets back, for each issue:
   - a type: bug, feature, question, or duplicate
   - for duplicates, the number of the matching issue, when the model finds one among the other open issues fetched in the same run
   - up to three suggested labels
   - a priority from P0 to P3
   - a one-sentence summary and a one-sentence reason
4. Prints a Markdown or JSON report. Issues that could not be triaged are listed separately instead of aborting the run.
5. Optionally adds labels with `--apply`. See [Applying labels](#applying-labels).

The system prompt lives in [`prompts/triage.md`](prompts/triage.md).

### Duplicate detection

Each request includes the numbers and titles of the other open issues fetched in this run (bounded by `--limit`), so the model can compare titles. It does not see the bodies of the other issues, closed issues, or issues beyond the limit, so treat "duplicate" as a suggestion to check, not a verdict. If the model names an issue that was not in that list, `duplicate_of` is left empty and the report shows "duplicate (no match found)".

### Model

The default model is `grok-4.7`, the model xAI's [models page](https://docs.x.ai/developers/models) recommends for general and code tasks. You can change it with `--model` or the `GROK_MODEL` environment variable, for example `--model grok-4.3`, which xAI lists at a lower price per token.

## Live demo

https://wl0502749-code.github.io/grok-issue-triage/

The demo page shows an illustrative sample report. It does not call the API.

## Quick start

Requires Node.js 20 or newer and an [xAI API key](https://console.x.ai/).

```bash
git clone https://github.com/wl0502749-code/grok-issue-triage.git
cd grok-issue-triage
npm install
npm run build
export XAI_API_KEY=your-key
npm start -- --repo owner/name --limit 20 --format md
```

Or link the `grok-issue-triage` command:

```bash
npm link
grok-issue-triage --help
```

## Options

| Option | Default | Description |
|---|---|---|
| `--repo owner/name` | required | Repository to triage |
| `--format md\|json` | `md` | Report format |
| `--limit N` | `20` | Maximum number of issues, 1 to 200 |
| `--model name` | `grok-4.7` | Grok model to use |
| `--concurrency N` | `4` | Parallel Grok requests, 1 to 8 |
| `--apply` | off | Dry run: show which existing labels would be added |
| `--yes` | off | With `--apply`, actually add the labels (needs `GITHUB_TOKEN` with permission to edit issues) |
| `-h`, `--help` | | Show help |

Options also accept the `--name=value` form. Invalid values exit with an error message.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `XAI_API_KEY` | yes | xAI API key |
| `GITHUB_TOKEN` | only for `--apply --yes` | Optional for reading: raises the GitHub rate limit and allows private repositories you can access. Required to write labels. |
| `GROK_MODEL` | no | Default model when `--model` is not given |

Without `GITHUB_TOKEN`, issues are read anonymously, so GitHub's unauthenticated rate limit applies and only public repositories can be read.

## Applying labels

Model output is treated as untrusted, because issue text can try to influence it. So:

- `--apply` on its own is a **dry run**. It prints the planned changes and writes nothing.
- Labels are only added with `--apply --yes`.
- Only labels that **already exist in the repository** are ever added, matched case-insensitively. Suggested labels that do not exist are shown in the report but never created. Labels the issue already has are skipped.
- At most three labels are considered per issue, after trimming, lowercasing, and cutting them to 50 characters.
- The report is printed before any label is written, and each write is logged. If a write fails, the others still run and the exit code is 1. Labels added by mistake have to be removed by hand.

## Failures, retries, and exit codes

- Each issue is triaged independently, with up to 4 requests in parallel by default. A failed request or an invalid reply only affects that issue; it is listed under "Failed issues".
- Requests to xAI are retried up to twice on HTTP 429, HTTP 5xx, and network errors, with backoff. Requests time out after 120 seconds (GitHub requests after 60 seconds).
- Issue bodies longer than 8,000 characters are truncated before being sent.
- Exit code is `0` when a report was produced, even if some issues failed. It is `1` for usage errors, missing keys, GitHub fetch errors, when every issue failed, or when a label write failed.

## Example output

See [`examples/sample-report.md`](examples/sample-report.md) and [`examples/sample-report.json`](examples/sample-report.json). These are hand-written illustrative samples, not real runs; no API key was used to produce them.

```markdown
# Issue Triage: owner/name

4 open issue(s) triaged. Model: `grok-4.7`. Generated: 2026-01-01T00:00:00.000Z.

| Issue | Type | Priority | Suggested labels | Existing labels to add | Summary | Reason |
|---|---|---|---|---|---|---|
| [#1](https://github.com/owner/name/issues/1) App crashes on startup | bug | P0 | bug, crash | bug | Startup crash blocks all users. | The app fails before the main window opens. |
| [#2](https://github.com/owner/name/issues/2) Crash at launch on Windows | duplicate of #1 | P1 | bug | bug | Reports the same startup crash as #1. | Same symptoms as #1. |
```

The JSON report is an object with `repo`, `model`, `generated_at`, `usage` (token counts), `results`, and `failed`.

## How it works

```text
GitHub issues + repo labels -> Grok (xAI Responses API, JSON schema) -> Markdown / JSON report -> optional labels (--apply dry run, --apply --yes writes)
```

## Limits

- Suggestions come from a language model and can be wrong. Review them before acting on them.
- There is no evaluation of accuracy against maintainer-assigned labels yet.

## Project layout

```text
src/        CLI, argument parsing, GitHub client, Grok client, label filtering, report rendering
prompts/    System prompt (triage.md)
tests/      Vitest tests (network calls are mocked)
examples/   Illustrative sample reports
docs/       Static demo page for GitHub Pages
scripts/    README link check used in CI
```

## Development

```bash
npm ci
npm run build
npm run typecheck
npm test
npm run check:readme
node dist/cli.js --help
```

## License

[MIT](LICENSE)
