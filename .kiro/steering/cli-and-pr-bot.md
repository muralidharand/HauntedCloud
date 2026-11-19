---
inclusion: fileMatch
fileMatchPattern: ["apps/cli/**", "apps/action/**", "docs/PR_BOT.md", "scripts/demo-pr.*", "packages/engine/src/diff/**", "packages/engine/src/report/**", "packages/engine/test/diff/**", "packages/engine/test/report/**", "demo/**", "packages/theme/**", ".github/workflows/haunted-pr.yml"]
---
# CLI and PR bot (shared values)
Shared by the `cli-and-pr-bot` spec, the CLI, the action and the diff engine module. Each value is defined in one code module (named in the last column); every other place imports it.

## Vocabulary
- **Plan**: one `plan.json` (`terraform show -json`), plus optional `.tf` source files.
- **Change report** (`ChangeReport`): the result of `diffScans(base, head)`; engine type, plain security terms.
- **New path / closed path**: a listed attack path that fails the step test in "New and closed path" below. A path is named by its node sequence (`nodes.join('>')`); risk and detection never change it. Two entries (one new, one closed) may share a node sequence when the step kind changed (a reroute).
- **Fail condition**: the test an exit code is based on (`--fail-on`).

## Shared values
| Value | Rule | Defined in |
| --- | --- | --- |
| Exit codes | `0` ok, `1` fail condition met, `2` usage or input error (bad flag, unreadable file, invalid plan). Nothing else. | `apps/cli/src/exit-codes.ts` |
| Severity | From `security-rules.md` ("critical: on an attack path to a crown jewel from the internet"), refined by step confidence (`risk-scoring.md`): a path is `critical` when its `confidence` is `certain` (every step certain) and `high` when it is `conditional` (it exists only through at least one conditional step). Never from the risk score. `pathSeverity(path)` returns `critical` or `high`. | `packages/engine/src/diff/severity.ts` |
| `--fail-on` values | `new-path`, `critical`, `high`, `never`. Default: `new-path` for `diff`, `never` for `scan`. `scan` rejects `new-path` with exit 2 (it has no base). | `packages/engine/src/diff/fail.ts` (flag parsing in `apps/cli/src/fail-on.ts`) |
| Fail conditions | `new-path`: `newPaths` or `newlyReachableJewels` is not empty. `critical`: at least one counted path has severity `critical`. `high`: at least one counted path exists (severity `high` or worse, so any path). Counted paths: on `diff`, the new paths; on `scan`, every listed path. | `packages/engine/src/diff/fail.ts` (flag parsing in `apps/cli/src/fail-on.ts`) |
| `--min-risk <0-100>` | Optional integer, no default (no filter). A path with `risk.score` below it is not counted for the fail condition and is left out of the human, markdown and SARIF output, and each of those outputs says how many were hidden with the exact text `N path(s) below risk M not shown` (`1 path below risk 40 not shown`, `3 paths below risk 40 not shown`), nothing when N is 0: a line in human and markdown (in the comment, under the table), and in SARIF a `toolExecutionNotifications` entry (level `note`) with the same text plus `runs[0].properties.hiddenBelowRisk` (the count). `--json` is never filtered. A value that is not an integer from 0 to 100 is exit 2. The action input is `min-risk`. It never changes severity, only which paths count and show. | `packages/engine/src/report/min-risk.ts` (`filterByMinRisk`, `hiddenText`; flag parsing in `apps/cli/src/min-risk.ts`) |
| New and closed path | A head path is new only when at least one of its steps (`nodes[i]`, `nodes[i+1]`, `edgeKinds[i]`) is not an edge of the base graph; a base path is closed only when at least one of its steps is not an edge of the head graph. The top-k lists never decide it. A path whose steps all exist in both graphs is never new or closed. | `packages/engine/src/diff/steps.ts` |
| Output formats | `human` (default), `json`, `markdown`, `sarif`. At most one of `--json`, `--markdown`, `--sarif`; two of them is exit 2. | `apps/cli/src/formats.ts` |
| Sticky comment marker | The first line of the comment body is exactly `<!-- hauntedcloud-pr-bot:v1 -->`. The action finds its comment by this marker, never by author or position. | `packages/engine/src/report/comment.ts` |
| Comment size | Body is at most 60000 characters (GitHub limit is 65536). Over the limit: lists are cut, the table keeps its header and a line "N more not shown; see the SARIF or job log". Mermaid shows at most 5 new paths. | `packages/engine/src/report/comment.ts` |
| SARIF | Version `2.1.0`. One rule `HC-PATH-001` (name `AttackPath`); one result per attack path; `ruleId` `HC-PATH-001`; `level` `error` when `critical`, `warning` when `high`; `partialFingerprints.hauntedcloud/v1` = hash of `nodes.join('>')`. Location: `locations[0]` is the evidence file and line of the first step that has a known line (`line >= 1`); the evidence locations of the other steps with a known line are `relatedLocations` (ids in step order, `message.text` "step N: <from> to <to>"); when no step has a known line, a result with no `locations`. Paths in SARIF are never truncated. | `packages/engine/src/report/sarif.ts` |
| Vocabulary | `Vocabulary` type and `PLAIN_VOCABULARY` (the only words the engine knows) in `packages/engine/src/report/vocabulary.ts`. The themed `HAUNTED_VOCABULARY` is built from the `THEME` table in `packages/theme/src/vocabulary.ts`, so each themed word exists once. `apps/web`, `apps/action` import `@hauntedcloud/theme`; the CLI and the engine never do. | `packages/theme/src/` |
| Secrets in output | Values redacted by the loader (`{ redacted: true }`) never appear in any format. A test greps every golden output for the fixture's fake key and secret strings. | `apps/cli/test/no-secrets.test.ts` |
| Fork PRs | The action never uses `pull_request_target`. When the token cannot write (`pull-requests` is read-only, as on fork PRs), it writes the comment markdown to the job summary and exits per `--fail-on`; it never fails because of a 403. | `apps/action/src/main.ts` |

## Rules
- The CLI and the action import only `@hauntedcloud/engine` (structure.md). The diff, the change report, the plan-to-scan pipeline, the fail evaluation and the pure renderers (summary, markdown comment, Mermaid, SARIF) live in the engine, which takes a `Vocabulary` as data and ships only the plain one; Halloween wording lives only in `packages/theme` (shared by `apps/web` and `apps/action`). The apps only read files, print and post.
- Neither app reads cloud credentials, calls AWS, runs `terraform`, or makes a network call other than the GitHub API from the action.
- Formatters are pure: `(report) => string`, no clock, no environment, no absolute paths. Paths in output are relative to the working directory and use `/`.
- Output order is deterministic: paths by risk descending then node sequence; sets sorted with `compareStrings`.