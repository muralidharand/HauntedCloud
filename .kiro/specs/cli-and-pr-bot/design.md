# Design Document
## Overview
`cli-and-pr-bot` runs the existing engine in two new places: a terminal command and a pull request comment. All security logic stays in `@hauntedcloud/engine`; the apps read files, call the engine, print or post.
Five parts (the fifth is the small shared theme package below):
1. **Engine additions** (`packages/engine/src/diff/` and `packages/engine/src/report/`): `loadPlanScan` (plan text to scan), `pathSeverity`, `diffScans` (the `ChangeReport`), and pure renderers (markdown comment body, Mermaid, SARIF, change summary). Pure strings in and out, no `fs`, no clock, no network.
2. **CLI** (`apps/cli`): `commander` commands `scan` and `diff`, file reading, human and JSON formatters, `--fail-on`, `--min-risk`, `--watch`, exit codes.
3. **Action** (`apps/action`): reads inputs, loads the two plans through the CLI-independent engine API, renders the body, posts or updates one comment through a small GitHub client interface, writes outputs and the optional SARIF file. Bundled with `ncc` into a committed `dist/`.
4. **Docs, demo and workflow**: `docs/PR_BOT.md`, `scripts/demo-pr.mjs`, `.github/workflows/haunted-pr.yml`.
Steering already updated for this spec (steering first): `.kiro/steering/cli-and-pr-bot.md` (exit codes, severity, `--fail-on`, `--min-risk`, step rule for new and closed paths, SARIF shape, marker, size limits). Every constant below is defined once in the module the steering names.
### Why the renderers live in the engine
The CLI `--markdown` and `--sarif` output and the action comment must be the same text, and an app cannot import another app. So the pure renderers are engine modules. Halloween words are not engine words (structure.md): the renderers take a `Vocabulary` object as data, and the engine ships only the plain one. The action passes the themed `HAUNTED_VOCABULARY` from the new shared package `packages/theme`. The CLI uses the plain one.
### Versions
Checked against npm on 2026-11-19 (task 1) and pinned exactly, as in `analyst-view`:

| Package | Version | Used by |
| --- | --- | --- |
| `commander` | 15.1.0 | apps/cli |
| `chalk` | 6.0.1 | apps/cli |
| `@actions/core` | 3.0.1 | apps/action |
| `@actions/github` | 9.1.1 | apps/action |
| `@vercel/ncc` | 0.45.0 | apps/action bundle (`dist/`) |
| `esbuild` | 0.28.2 | CLI bundler (chosen over `tsup`: no extra layer, one binary, fast); also devDependency of the action |
| `ajv` | 8.20.0 (already in the engine) | engine tests |
| `ajv-formats` | 3.0.1 | engine tests |
| `js-yaml` | 5.5.0 | engine tests (docs workflow test) |
| `vitest`, `typescript`, `eslint`, `typescript-eslint`, `@types/node` | same as the engine | every new workspace |

Spike result (task 1, Node 22.14, Windows):
- `esbuild --bundle --platform=node --format=esm --target=node20` bundles `@hauntedcloud/engine` (TypeScript source, `main: ./src/index.ts`) with `scan` and `terraformPlanSource` into one 1.2 MB file; `node` ran it on the manor plan (1 attack path).
- `ncc build` (0.45.0) bundles the same entry directly from TypeScript, no fallback needed (ESM output because the workspace is `type: module`); `node` ran it with the same result. The `esbuild`-then-`ncc` fallback is not needed.
- The SARIF 2.1.0 schema is draft-04. ajv 8 compiles it after the test loader deletes the top-level `\$schema\` and `id` keys, with `strict: false` and `ajv-formats` (see `packages/engine/test/report/schemas/SOURCE.md`).
- `terraform` is not installed on this machine, so `npm run fixtures:plan` cannot run locally yet. Task 11 needs it: install Terraform 1.x (for example `winget install Hashicorp.Terraform`) before task 11. CI installs it with `hashicorp/setup-terraform`.
## Shared theme package (`packages/theme`)
```
packages/theme/
  package.json        # @hauntedcloud/theme, main/types/exports: ./src/index.ts, like the engine
  src/theme.ts        # THEME, ConceptId, ThemeEntry, THEMED_WORDS (moved from apps/web/src/game/theme.ts)
  src/vocabulary.ts   # HAUNTED_VOCABULARY, built from THEME
  src/index.ts
  test/wording.test.ts
```
- The move is a rename plus a re-export: `apps/web/src/game/theme.ts` becomes `export * from '@hauntedcloud/theme';`. Existing imports (`../theme`) and `theme.test.ts` keep working; the part of that test that checks one entry per concept moves with the data, and the "no themed words outside theme.ts" part moves to `packages/theme/test/wording.test.ts`, scanning the engine, CLI and action sources as well (explicit allow list: the theme package, `docs/`, `.kiro/`, the web UI files the current test allows, action test snapshots).
- `HAUNTED_VOCABULARY.entryPoint` is `[THEME.entryPoint.name.toLowerCase(), plural]`, and so on; the PR word is "PR". Plural forms are one small table in `vocabulary.ts` (the only new words: plurals).
- Dependencies: `@hauntedcloud/engine` as a type-only import (`import type { Vocabulary }`). `apps/web` and `apps/action` depend on `@hauntedcloud/theme`. The engine and the CLI do not. Next.js `transpilePackages` lists it, as for the engine.
- A dependency-direction test (in the wording test file) asserts that no file in `packages/engine/src` or `apps/cli/src` imports `@hauntedcloud/theme`.
## Architecture
```mermaid
flowchart LR
  subgraph apps[Apps: read, print, post]
    CLI[apps/cli: haunted scan, diff]
    ACT[apps/action: dist/index.js]
  end
  subgraph engine[packages/engine]
    LPS[loadPlanScan]
    SC[scan]
    DF[diffScans]
    SV[pathSeverity]
    RP[report: markdown, mermaid, sarif, summary]
    RM[remediation: proposeFixes, renderPatch]
  end
  FS[(plan.json, .tf files)] --> CLI
  FS --> ACT
  CLI --> LPS
  ACT --> LPS
  LPS --> SC
  SC --> DF
  DF --> RP
  SC --> RM
  DF --> RM
  RP --> CLI
  RP --> ACT
  ACT -->|list, create, update comment| GH[(GitHub API)]
```
Nothing in the engine knows about files, argv, GitHub or colours.
## Engine: `loadPlanScan`
`packages/engine/src/diff/load.ts` (exported from `index.ts`):
```ts
interface LoadPlanInput {
  label: string;                       // file name used in diagnostics and evidence
  plan: string | object;               // plan.json text or parsed object
  sourceFiles?: SourceFile[];          // .tf texts with names (remediation-loop type)
  requiredAccess?: RequiredAccess[];
  kPathsPerJewel?: number;             // default: the scan default (5)
}
type LoadPlanResult =
  | { ok: true; scan: AnalyzedScanResult; resources: RawResource[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };
function loadPlanScan(input: LoadPlanInput): LoadPlanResult;
```
It is the body of today's `loadPlan` in `apps/web/src/analyst/load.ts` (`terraformPlanSource.load`, `mapAndLink`, `scan`), moved without behaviour change. `MAX_FILE_BYTES` is checked here. The web `loadPlan` becomes a thin wrapper that maps `Diagnostic` to `UiDiagnostic` and builds `ScanSession`. The analyst unit tests and the Playwright tests stay unedited and must pass (task gate). `.tf` source files are not parsed by this function; they are kept for the remediation context (the CLI and action pass them on to `buildRemediationContext`).
## Engine: severity
`packages/engine/src/diff/severity.ts`:
```ts
type Severity = 'critical' | 'high';
const pathSeverity = (p: Pick<AttackPath, 'confidence'>): Severity =>
  p.confidence === 'certain' ? 'critical' : 'high';
```
`AttackPath.confidence` is `certain` only when every step is certain (`risk-scoring.md`). `severityRank` orders `critical` before `high` for sorting. The score is never an input.
## Engine: `diffScans`
`packages/engine/src/diff/diff.ts`:
```ts
function diffScans(base: AnalyzedScanResult, head: AnalyzedScanResult): ChangeReport;
```
### Step rule (`diff/steps.ts`)
`stepKey(from, to, kind) = from|kind|to` (the `edgeKey` convention of the graph). `edgeSet(graph)` is the set of `edgeKey` over `graph.edges`, all kinds, certain and conditional.
- A head path is **new** when some `i` has `stepKey(nodes[i], nodes[i+1], edgeKinds[i])` not in `edgeSet(base.graph)`.
- A base path is **closed** when some `i` has that key not in `edgeSet(head.graph)`.
Only the listed paths (`attackPaths`) are candidates, so the report is "listed paths that changed". It never reads the top-k order to decide, so a path that falls out of or into the top k with all steps intact is neither new nor closed. The primary kind of a step can change when a parallel edge of the same node pair is removed or added; the node sequence is the same and the step key differs, so the base entry is closed and the head entry is new (a reroute). Both are shown, and the summary line counts them (a reroute is "1 new path and 1 closed").
A path hidden by the top-k limit in head is not listed and so not reported as new; `newlyReachableJewels` (reachability, below) still catches a jewel that became reachable. The report carries `headListedLimit` (the `kPathsPerJewel` used, default 5) so output can say "showing the top N paths per jewel".
### Reachability sets
Same functions as remediation validation (`hopDistances`, `listCrownJewels`, `internet` as start): `reachable(scan)`, `jewelsReached(scan)`, entry points from `listEntryPoints`.
- `newEntryPoints` / `closedEntryPoints`: entry point ids in head not in base, and the reverse.
- `newlyReachableJewels` / `noLongerReachableJewels`: jewels reached from `internet` in head not in base, and the reverse (a jewel pinned or tagged into existence counts when it is also reached).
### Detection changes
For a step key present in both graphs (the intersection), `base edge.logged` and `head edge.logged` are compared on the edges of the graphs, not on lists. `true` to `false` or `null` is a **silenced step**; `false` or `null` to `true` is a **restored step**. Each entry carries the step key, the evidence location of the head edge (the base edge for restored), and the keys of the listed paths in head that contain the step. Steps of new paths are not listed here (their detection is in the path entry).
### Edge and access changes
`addedEdges` and `removedEdges` (edge keys, sorted) and `requiredAccessChanged` (the required access items in base whose edge is gone in head). They explain the result; they decide nothing.
### `ChangeReport` (Zod schema, exported, strict)
```ts
interface ChangeReport {
  version: 1;
  newEntryPoints: string[];            closedEntryPoints: string[];
  newlyReachableJewels: string[];      noLongerReachableJewels: string[];
  newPaths: PathChange[];              closedPaths: PathChange[];
  keptPathCount: number;
  silencedSteps: StepChange[];         restoredSteps: StepChange[];
  addedEdges: string[];                removedEdges: string[];
  requiredAccessChanged: { from: string; to: string; kind: string }[];
  kPathsPerJewel: number;
  counts: { newEntryPoints; closedEntryPoints; newPaths; closedPaths; newlyReachableJewels; silencedSteps; restoredSteps: number };
}
interface PathChange {
  key: string;                         // nodes.join('>')
  path: AttackPath;                    // from head (new) or base (closed), unchanged
  severity: Severity;
  detection: { label: string | null; firstLoggedStep: number | null; stepCount: number; silentSteps: number; stealth: number } | null;
  evidence: { step: number; file: string; line: number }[];   // steps with a known line (>= 1), in order
  newSteps: number[];                  // indexes of the steps missing from the other graph (new) or head graph (closed)
}
```
Sorting: new and closed paths by `risk.score` descending, then `key`; all id lists with `compareStrings`. The report holds no clock, no absolute path and no source text. `diffScans` copies nothing it mutates; it does not mutate inputs.
`diffScans(x, x)` yields empty lists because both graphs equal and every step exists in both.
### Relation to remediation validation
`validateFixes` compares `listed` path keys. For fixes, which only remove edges, a surviving path can only keep or improve its rank, so a base path that survives (all steps present) stays in the after top-k, and a path whose step was removed leaves it. The closed paths by the step rule equal the closed keys of the validation for every fix the engine proposes. This is a property test (Requirement 2.10), not an assumption: if it fails for a house, the design is revisited.
## Engine: reports (`packages/engine/src/report/`)
Pure functions, each `(input, options) => string`.
| Module | Function | Used by |
| --- | --- | --- |
| `vocabulary.ts` | `PLAIN_VOCABULARY`, `type Vocabulary` (`{ change: string; entryPoint: [one, many]; attackPath: [one, many]; crownJewel: [one, many] }`) | CLI (plain), action (themed, from its own `theme.ts`) |
| `summary.ts` | `summaryLine(report, vocab)`: "This {change} opens N new {entry point(s)} and M new {attack path(s)}, and closes K." Numbers only; zero clauses are dropped; "No change to attack paths" when the report is empty | CLI, markdown, action |
| `markdown.ts` | `renderComment(report, options)` | CLI `--markdown`, action |
| `mermaid.ts` | `renderMermaid(newPaths, options)` | `markdown.ts` |
| `sarif.ts` | `renderSarif(items, options)` | CLI `--sarif`, action |
| `min-risk.ts` | `filterByMinRisk(paths, minRisk)` returns `{ shown, hidden }`; `hiddenText(hidden, minRisk)` returns "3 paths below risk 40 not shown" (singular "1 path"), empty when 0 | CLI human, markdown, SARIF, action |
| `comment.ts` | `COMMENT_MARKER`, `COMMENT_MAX_CHARS`, `MERMAID_MAX_PATHS`, `MERMAID_MAX_NODES` | markdown, action |
`options` carries the vocabulary, `tfDirGiven` (diff or snippet fixes), the fix sections already rendered by the caller as `{ title, body }[]` (the engine's `renderPatch` runs in the caller because it needs the remediation context, which needs the source files), `minRisk`, and `marker: boolean`.
### Comment body layout (`renderComment`)
```
<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
{summaryLine}

| | Severity | Risk | Path | Detection |
| New | critical | 82 | internet → web → role → bucket | first seen at step 3 of 4 |
| Closed | ... |

```mermaid
flowchart LR ... (new paths)
```

### Suggested fixes
<details><summary>{fix title}</summary> ```diff ... ``` </details>

### Detection changes
- step ... became silent (file:line)

<sub>hauntedcloud {engine version}</sub>
```
Rules:
- Path text uses `→` and the Terraform address of each node (`labels.ts`: the node id without its `type:` prefix; `internet` stays), escaped for Markdown table cells (`|` becomes `\|`, newline removed, backtick escaped).
- The table lists new then closed paths, each group in report order. A cell with a detection label uses the engine label (`firstLoggedStep` of `stepCount` or "never logged", `visibility unknown`).
- WHEN `minRisk` is set, paths below it are left out and `hiddenText` is printed under the table (and in the human output) when any were hidden. In SARIF it is a `toolExecutionNotifications` note on `runs[0].invocations[0]` plus `runs[0].properties.hiddenBelowRisk`. The hidden count never includes paths excluded for other reasons.
- Truncation (`COMMENT_MAX_CHARS` 60000): first the fix sections are cut one by one from the end (each replaced by a line naming how many are hidden), then table rows from the end (header kept, with "N more not shown; see the SARIF or job log"), then the Mermaid block. The marker, heading and summary line are never cut. A test builds a 500-path report and checks the length and the marker.
### Mermaid (`renderMermaid`)
- `flowchart LR`; at most `MERMAID_MAX_PATHS` (5) paths, at most `MERMAID_MAX_NODES` (30) distinct nodes; when cut, a Mermaid comment line and a note under the block say so.
- Node ids are `n0`, `n1`, ... in first-seen order. Labels are quoted `n3["..."]` and escaped by one function: every character outside `[A-Za-z0-9 ._:/@-]` becomes an HTML entity (`#NN;` Mermaid form), so `"`, `<`, `>`, `[`, `]`, `|`, backtick, backslash and newline cannot end the label or inject syntax. Labels are cut to 48 characters with `...`.
- Edges are labelled with the step kind (a fixed set from the engine; escaped too). The `internet` node gets `classDef door`, the crown jewel `classDef jewel`, other nodes the default class. The classes are named by role, not by Halloween words; the action's theme only changes the legend text.
- Edges shared by several paths are drawn once.
### SARIF (`renderSarif`)
Input: a list of `{ path, severity, key }` plus the tool version. Output: a 2.1.0 log, `runs[0].tool.driver` with `name: "haunted"`, `version`, `informationUri`, `rules: [HC-PATH-001]` (help text: what an attack path is and how to read the result). Each result: `ruleId`, `level` (`error` for critical, `warning` for high), `message.text` ("critical: internet → a → b (risk 82)"), `partialFingerprints["hauntedcloud/v1"]` (stable hash of the key, using a small pure hash in the engine because no `crypto` in `src`), `locations[0]` (first step with `line >= 1`: `physicalLocation.artifactLocation { uri, uriBaseId: "%SRCROOT%" }`, `region.startLine`), `relatedLocations` (other steps with a known line, `id` per step, `message.text` "step N: from to to"), and `properties` (`riskScore`, `severity`, `steps`). With source files (`withSourceEvidence`), a step without a known line gets the start line of the resource block it leads into. A result without any evidence has no `locations`; the CLI notes this on stderr and the action leaves such results out (job summary says why). File names come from `evidence.file`; the renderer normalises `\` to `/` and drops any leading `./`. A path whose evidence file is absolute is made relative by a caller-provided `root` option; otherwise it is kept as is and a test makes sure no fixture output contains an absolute path.
`diff` emits one result per new path; `scan` one per listed path (after `--min-risk`).
## CLI (`apps/cli`)
```
apps/cli/
  src/
    main.ts            # commander setup, maps outcomes to exit codes
    exit-codes.ts      # 0, 1, 2
    fail-on.ts         # parseFailOn, evaluateFailOn(report or scan)
    min-risk.ts        # parseMinRisk, filterPaths
    formats.ts         # parseFormat (one of --json --markdown --sarif)
    io.ts              # readPlan, readTfDir (the only fs use)
    run-scan.ts        # scan command: pure core taking file contents
    run-diff.ts        # diff command core
    format/human.ts    # plain text formatter (chalk via a tiny style object)
    format/json.ts
    watch.ts
  test/ (golden/, schemas via engine tests)
  package.json         # bin: haunted -> dist/haunted.js
```
- The cores (`runScan`, `runDiff`) take `{ files, options }` and return `{ stdout, stderr, exitCode }`. They never touch `fs`, `process` or the clock, so the golden tests call them and the smoke test runs the built binary. `main.ts` is the only place with `process.exit`.
- `io.ts` reads the plan file(s) and the `.tf` files (`readdirSync`, skipping `.terraform`, `.git` and `node_modules`, sorted names, each file limited by `MAX_FILE_BYTES`). Paths in output are relative to the working directory with `/`.
- Imports are only from `@hauntedcloud/engine`. An ESLint `no-restricted-imports` rule (patterns `@hauntedcloud/engine/*`, `**/packages/**`) enforces it, and a test greps the sources.
- The bin is bundled to one file with `esbuild` or `tsup` (chosen in task 1) so `node apps/cli/dist/haunted.js` works with no workspace linking; `npm run build -w apps/cli` produces it.
### `scan`
1. `loadPlanScan` with the plan and the `.tf` files. `ok: false` prints the diagnostics and exits 2.
2. Human output sections in order: header (file, node and edge counts), entry points, top N paths (default 5) with severity, risk, node sequence and detection label, choke point (first of `chokePoints.edges`, with how many paths it closes), minimal fix set with cost, fixes, residual steps, diagnostics.
3. Fixes: `buildRemediationContext` with the scan, resources and source files; `proposeFixes(ctx, { kind: 'fixSet' })`; `renderPatch` gives the unified diff (when `.tf` files are given and the step is editable) or the snippet. A proposal that needs parameters prints the snippet with its placeholder and the line "needs a value: <label>". Residual steps come from the plan with their mitigations. No fix is applied, validated or written to disk here (the loop's validation is the web app's job; the CLI shows the proposal only).
4. Fail check: `evaluateFailOn(scan paths after --min-risk, failOn)`.
### `diff`
1. Load both plans (the `.tf` directory, when given, belongs to the head).
2. `diffScans(base, head)`; the text is built from the `ChangeReport` plus fixes for the head's minimal fix set restricted to steps that lie on new paths (`proposeFixes` with a `choke` selection per such step; steps with no generator are listed as residual).
3. Human sections: summary line (plain vocabulary), new entry points, newly reachable jewels, new paths, closed paths, detection changes, fixes.
4. Fail check on `newPaths`, `newlyReachableJewels` and severities.
### `--json`
`scan`: `{ scan: <AnalyzedScanResult>, severities: { P1: "critical", ... } }`. `diff`: `{ base: { scan, severities }, head: { scan, severities }, report }`. Stable serialisation by one `stableStringify` (sorted keys, 2 spaces, newline). The loader replaces sensitive values with `{ redacted: true }` before anything is built, so nothing in the scan holds them; a test checks the output.
### Fail evaluation (`fail-on.ts`)
```ts
type FailOn = 'new-path' | 'critical' | 'high' | 'never';
function counted(mode, report|scan, minRisk): AttackPath[];   // diff: report.newPaths paths; scan: attackPaths
function shouldFail(failOn, input, minRisk): boolean;
```
`new-path`: `report.newPaths` (after min-risk) or `newlyReachableJewels` not empty. `critical`: any counted path with `pathSeverity === 'critical'`. `high`: any counted path. `never`: false. `scan` with `new-path` is a usage error. The text of the result always prints first; `main.ts` then exits 1 when `shouldFail`.
### `--watch` (`watch.ts`)
A small state machine around a `run()` callback: `idle`, `running`, `pending`. A file event while `idle` schedules `run()` after a 250 ms debounce; while `running` it sets `pending`, and after the run ends exactly one more run starts. Inputs are watched with `fs.watch` on each file and on the `--tf` directory (non-recursive, then a recursive scan on each run to update the set); on Windows and network drives where `fs.watch` is unreliable, a 1 s mtime polling fallback is used. A failed run prints diagnostics and returns to `idle`. SIGINT closes the watchers and exits with the last exit code. The state machine takes injected `schedule`, `now` and `watchFiles` functions so tests use fake timers.
## Action (`apps/action`)
```
apps/action/
  action.yml          # runs: node20, main: dist/index.js
  src/
    main.ts           # reads inputs, orchestrates, sets outputs, setFailed
    inputs.ts         # parse and validate inputs
    github.ts         # GithubClient interface + Octokit adapter
    sticky.ts         # upsertStickyComment(client, ctx, body)
    summary.ts        # job summary writer
  dist/               # committed, built by ncc
  test/
```
Inputs and outputs are as in Requirement 8; `min-risk` is the numeric filter. `theme` input (`haunted` default, `plain`) chooses the vocabulary. Reading files uses `fs` in the action (it is an app).
### Flow
1. Parse inputs; read `base-plan`, `head-plan` and the `.tf` directory; a missing or invalid file calls `core.setFailed` naming the input; nothing is posted.
2. `loadPlanScan` for both; `diffScans`; fixes for the new paths as in the CLI `diff`.
3. `renderComment` with the themed vocabulary; the same `ChangeReport` feeds `renderSarif` when `sarif-output` is set.
4. Deliver by `comment` mode: `sticky` goes to `upsertStickyComment`; `summary` writes `$GITHUB_STEP_SUMMARY`; `off` does nothing. No pull request number in the event means the summary.
5. Set outputs and evaluate `fail-on` with the same function as the CLI (`shouldFail` lives in the engine, `packages/engine/src/diff/fail.ts`, and both apps import it; the CLI's `fail-on.ts` keeps only the flag parsing). The step fails with `core.setFailed("N new paths ...")` when the condition holds.
### Sticky update (`sticky.ts`)
```ts
interface GithubClient {
  listComments(pr: number, page: number): Promise<{ id: number; body: string; createdAt: string }[]>; // 100 per page
  createComment(pr: number, body: string): Promise<{ id: number }>;
  updateComment(id: number, body: string): Promise<void>;
}
```
`upsertStickyComment` pages through every comment until an empty or short page, collects those whose body starts with `COMMENT_MARKER`, and:
- none: `createComment`;
- one or more: `updateComment` on the oldest (by `createdAt`, then id); others are not touched;
- skips the update when the body equals the existing one (no needless edit);
- on an error with status 403 or 404 on create or update (read-only token, fork PR), returns `{ posted: false, reason }`; `main.ts` writes the summary and logs a notice. Any other error is rethrown.
Concurrent runs: two runs can both see no comment and both create one. The workflow uses a `concurrency` group per PR (`group: haunted-${{ github.event.pull_request.number }}`, `cancel-in-progress: true`), documented in `PR_BOT.md`; the oldest-wins rule above repairs any leftover duplicate on the next run.
The Octokit adapter uses the issues comments endpoints (`issues.listComments`, `issues.createComment`, `issues.updateComment`) with the token from `github-token`. It is the only code that imports `@actions/github`.
### Permissions and forks
`action.yml` documents `contents: read` and `pull-requests: write`. On a fork PR under `pull_request` the token is read-only, so the update or create fails with 403; the action then writes the summary and still applies `fail-on`. The action never reads the PR's head code with elevated permissions and never runs it; it only reads the files the workflow hands it. The docs forbid `pull_request_target` for this use.
### Bundling
`node scripts/build.mjs [outDir]` runs `ncc build src/index.ts -o <outDir> --no-cache --quiet` (default `dist/`), with the engine and theme bundled in. `src/index.ts` is the entry (it wires `run` from `main.ts` to `@actions/core`); `main.ts` holds the flow so tests call it with a recorded host. `dist/` is committed (`.gitignore` re-includes `apps/action/dist/`). A CI job (`build-action`, task 12.1) rebuilds and runs `git diff --exit-code apps/action/dist`; locally, `apps/action/test/dist.test.ts` rebuilds into a temp directory with the same script and fails when the result differs from the committed `dist/`. The same test checks that the bundle holds no fixture text and no secret-like value (the fake fixture keys included), and `scripts/secret-scan.mjs` scans `apps/action/dist`. The bundle contains no Node-only code from the engine because the engine has none; the action itself uses `fs`.

### Dry-run mode
Set the input `dry-run: true` or the environment variable `HAUNTEDCLOUD_DRY_RUN=1` (the input wins when set). The action then reads the two plans as usual, renders the comment body and prints it to stdout; it makes no GitHub call (no client is built, no token needed), writes no job summary and does not touch `GITHUB_OUTPUT`. Everything else (outputs, failure messages, notices) goes to stderr as plain lines, and a failed `fail-on` sets exit code 1. The SARIF file is still written when `sarif-output` is set. This lets the real PR comment be produced locally, with no network:
```
INPUT_BASE_PLAN=fixtures/haunted-houses/asylum/plan.json INPUT_HEAD_PLAN=demo/asylum-extra-door/plan.json INPUT_FAIL_ON=never HAUNTEDCLOUD_DRY_RUN=1 node apps/action/dist/index.js
```
Inputs may be given as `INPUT_BASE_PLAN` (underscores) because most shells cannot set `INPUT_BASE-PLAN`.
## Docs, demo, workflow
### `docs/PR_BOT.md`
Sections: what it does, quick start (copy-paste workflow), generating `plan.json` in CI (`terraform init -backend=false`, `plan -out`, `show -json`, with the credentials note), offline variant (fixture plans, no Terraform), inputs and outputs table, exit codes and `--fail-on`/`--min-risk`, fork PRs and `pull_request_target`, SARIF upload (optional, with the Advanced Security note for private repositories), sticky comment and marker, limits, the demo. A test extracts fenced YAML blocks, parses them with `js-yaml`, and checks the `with:` keys of every `uses: ./apps/action` or the published name against the `action.yml` inputs.
### `scripts/demo-pr.mjs`
1. Refuse when `git status --porcelain` is not empty or the branch `demo/asylum-extra-door` exists.
2. `git checkout -b demo/asylum-extra-door`.
3. Copy `fixtures/haunted-houses/asylum/main.tf` to `demo/asylum-extra-door/main.tf` and add one extra internet-facing resource block (its text lives in `scripts/lib/demo-door.tf.txt` so it is reviewable; the resource is chosen in task 12 by scanning the asylum, so that it opens a new path to a crown jewel; fake values only; the "INTENTIONALLY VULNERABLE" header is kept). Write `demo/asylum-extra-door/BASE` containing `asylum`.
4. Produce `demo/asylum-extra-door/plan.json` by the same offline method as `scripts/fixtures-plan.mjs` (reusing `scripts/lib/terraform.mjs`). When Terraform is missing, the script stops and says how to install it; it never hand-writes a plan unless the user passes `--handwritten`, which patches the committed asylum plan with the resource's planned values and records that in `demo/asylum-extra-door/README.md` (the fixture provenance rule).
5. `git add demo` and `git commit`; print the next commands (`git push`, open the PR). No push, no network.
The answer key, `expected.json` and snapshots of `fixtures/haunted-houses/asylum` are untouched, and `demo/` is not a house, so `fixtures:validate` and the snapshot tests ignore it. The demo directory is added to the secret-scan allowlist check like the fixtures (fake values only).
### `.github/workflows/haunted-pr.yml`
`on: pull_request` with `paths: ['fixtures/haunted-houses/**/*.tf', 'demo/**/*.tf']` (the second path is the demo copy; see the question at the end); `permissions: contents: read, pull-requests: write`; `concurrency` per PR. It never uses `pull_request_target`.
1. Check out the PR merge ref (head) into `head/` and the base sha into `base/` (`actions/checkout`, no credentials persisted).
2. Find the changed directory from `git diff --name-only <base> <head> -- 'fixtures/haunted-houses/**/*.tf' 'demo/**/*.tf'` (first directory, sorted). The base house is the same directory at the base sha, or the house named in `<dir>/BASE` for a demo directory.
3. `hashicorp/setup-terraform`, then for each side: `terraform init -backend=false -input=false`, `terraform plan -refresh=false -lock=false -input=false -out=plan.out`, `terraform show -json plan.out > plan.json`, with `env` holding fake credentials (`AWS_ACCESS_KEY_ID=AKIAEXAMPLEHAUNTED01`, a fake secret, `AWS_EC2_METADATA_DISABLED=true`). The provider block in the houses already has the skip flags (`skip_credentials_validation`, `skip_requesting_account_id`, `skip_metadata_api_check`); the step checks that and fails otherwise. Never `terraform apply`.
4. `uses: ./base/apps/action` with `base-plan`, `head-plan`, `tf-dir`, `comment: sticky`, `fail-on: new-path` (the demo PR shows a failing check next to the comment; it is never merged). The action comes from the base checkout (trusted code), not from the PR.
The workflow header comment states: the fake credentials are placeholders no cloud accepts; only this workflow runs Terraform; the action itself never does.
## Correctness properties
1. `diffScans(x, x)` is empty (all lists empty, counts 0).
2. Step rule: a listed path whose every step exists in both graphs is in neither `newPaths` nor `closedPaths`, for any `kPathsPerJewel`; one with a missing step is always reported.
3. Symmetry: `closedPaths(a, b)` and `newPaths(b, a)` have the same keys (same for entry points and jewels).
4. Remediation agreement: for each house and each proposed fix set, `closedPaths` keys of `diffScans(before, after)` equal the closed keys of `validateFixes`, and `newPaths` is empty unless the validation flags `opens-path`.
5. Determinism: shuffled resource order gives an identical `ChangeReport` and identical rendered outputs.
6. Severity: `pathSeverity` is `critical` exactly when every step is `certain`; never depends on the score.
7. Fail evaluation: `never` never fails; `high` fails exactly when `critical` fails or a conditional counted path exists; raising `--min-risk` never turns a pass into a fail.
8. Renderers: the Mermaid and Markdown outputs of a path whose node names contain any of the characters `"`, `<`, `>`, `[`, `]`, `|`, backtick, `\`, `$`, `{`, newline are parseable and contain no unescaped copy of them; the comment is at most `COMMENT_MAX_CHARS` and starts with the marker.
9. Sticky: for any list of existing comments, the logic creates a comment iff none has the marker, updates the oldest marked one otherwise, and never creates a second.
10. No secret values: the fixtures' fake secret strings never appear in any output.
## Testing
| Layer | What |
| --- | --- |
| Engine unit | `loadPlanScan` (valid, invalid, oversize), `pathSeverity`, `diffScans` on hand-built graphs (new door, closed path, reroute, silenced step, restored step, jewel newly reachable, top-k edge case with `kPathsPerJewel` 1), renderers |
| Engine property | properties 1 to 8 with fast-check; 4 uses the three houses and `proposeFixes` |
| Engine schema | every `renderSarif` result validates against the committed SARIF 2.1.0 schema with `ajv` (`packages/engine/test/report/schemas/sarif-2.1.0.json`, with a `SOURCE.md` giving URL and date) |
| CLI golden | `apps/cli/test/golden/<house>/<scan\|diff>.<human\|json\|markdown\|sarif>[.tf]` for three houses; `npm run goldens -w apps/cli` rewrites them; the test fails on drift |
| CLI exit codes | table test over command, fail-on, min-risk and outcome |
| CLI watch | state machine with fake timers: debounce, pending run, failed run, SIGINT |
| CLI smoke | built binary on the manor plan: exit code and first lines |
| Action | `renderComment` snapshots (6 cases), sticky logic with a mock client (8 cases of Requirement 13.4), inputs parsing, `main` flow with a mock client and temp files |
| Docs | YAML blocks of `PR_BOT.md` parse and match `action.yml` |
| Demo | `demo-pr` pure part: base equals asylum, head adds the door, `diffScans` reports at least one new entry point and path; the git part runs in a temporary repository |
| Lint | `no-restricted-imports` for deep engine paths in both apps; no Halloween names in `packages/engine/src`, `apps/cli/src` (a grep test with the theme word list from `theme.ts` of the web app) |
## Open points
- **Primary-kind reroutes** show as one closed and one new path. Accepted because the user-visible risk can change.
- **k-limit.** Paths beyond the top k per jewel are not listed, so a diff cannot name them. The report says which k it used. Raising k for diffs would break agreement with remediation validation, so it is not done.

### Decision: the demo door (task 11.1, made early)
The asylum has 1 entry point (`aws_lambda_function_url.api`) and 2 attack paths. The door is one extra resource, `aws_lambda_function_url.live`: a second unauthenticated URL (`authorization_type = "NONE"`, `qualifier = "live"`) on the existing function `aws_lambda_function.api`. It is a single block, needs no new role or secret, and routes through the same pass-role step to the admin role. `haunted diff` of the asylum against the demo head reports 1 new entry point (`entry:aws_lambda_function_url.live`) and 2 new critical paths (risk 82 and 80), one per crown jewel, with the existing pass-role fix proposed. Rejected: a new function plus URL (two resources), and an EC2 instance with an open security group (several resources, changes the story). Text: `scripts/lib/demo-door.tf.txt`. Terraform was not installed, so `demo/asylum-extra-door/plan.json` is the asylum plan with this resource added by hand (stated in that directory's README); regenerate it with real Terraform when available.

### Decision: where the demo files live (task 11, after stop 2)
The demo directory `demo/asylum-extra-door/` is created only by `scripts/demo-pr.mjs` on the demo branch, never on the working branch: a pull request needs the files to be new against its base. The early hand-made copy was removed from the working branch. Tests and the golden case build the same files in memory with `buildDemoFiles` (`scripts/lib/demo-pr.mjs`: the asylum `main.tf` plus `scripts/lib/demo-door.tf.txt`, and the asylum plan patched by hand), so they never depend on the branch. The script prepares everything (including the Terraform plan) before it touches git, so a failure leaves the repository unchanged. Terraform was not installed here, so the branch plan comes from `--handwritten`; with Terraform on the PATH the same script writes a real plan.

## Revisions after implementation

- **Shared code moved into the engine.** The apps cannot import each other, so the report renderers, the diff (`diff/`) and `loadPlanScan` live in `packages/engine`. Only `packages/theme` knows Halloween words; the wording test keeps them out of the engine.
- **Severity** is `critical` when every step is certain and `high` when the path is conditional, never a score threshold (user decision after the design).
- **SARIF** falls back to the resource block line when `--tf` is given; the action leaves out results with no location and says why. Decided at the stop after task 9, with the comment layout ("Fix this PR's change" before "Existing risk on this route", Terraform addresses instead of node ids, a "New crown jewels at risk" line).
- **`--min-risk` states what it hid.**
- **`apps/action/dist` is committed.** A test rebuilds it into a temp directory and fails when it differs, and CI repeats the check. The secret scan covers the bundle.
- **The demo** is not a committed folder: `scripts/demo-pr.mjs` creates the files on a demo branch, because a pull request needs files that are new against its base. The demo workflow checks out the head in the workspace root and the base in `base/`. Terraform was not installed locally, so the local walkthrough used `--handwritten`.
- **Task 3.8** (diff and remediation agreement) was a conditional stop that did not fire: the agreement test passed for all three houses.
- **Flaky test:** one layout test (`dense graphs make routes cross`) hit its 5 s timeout under load and got an explicit 15 s timeout. Its assertions did not change.
- **Not done:** the demo branch was not pushed and no pull request was opened by the run.
