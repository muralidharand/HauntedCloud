# Requirements Document
## Introduction
The `cli-and-pr-bot` feature puts the engine into a team's daily workflow. A CLI (`haunted`) scans a plan in a terminal or in CI, and a GitHub Action posts one sticky pull request comment that says which attack paths a Terraform change opens or closes. Both run the same engine code. Neither needs cloud credentials, runs Terraform, or prints a secret value.
Scope:
1. Engine additions in `packages/engine/src/diff/`: `loadPlanScan` (plan text to `ScanResult`, shared with the CLI and the action) and `diffScans` (base and head `ScanResult` to a `ChangeReport`).
2. `apps/cli` (Node, may read files): `haunted scan` and `haunted diff`, four output formats, `--fail-on` exit codes, `--watch`.
3. `apps/action`: a JavaScript GitHub Action with a committed bundled `dist/`, one sticky PR comment with a summary, a table, a Mermaid diagram and suggested fixes, optional SARIF upload.
4. `docs/PR_BOT.md` with a complete example workflow, how to produce `plan.json` in CI, and an offline variant.
5. A demo script that creates a branch with the asylum plus one extra haunted door.
6. A small shared package `packages/theme` (`@hauntedcloud/theme`) that holds the themed words once, for `apps/web` and `apps/action`.
7. Golden-output, property, exit code, comment rendering, sticky-update and SARIF schema tests.
Non-goals: running `terraform` or any cloud call, applying fixes, live AWS mode, `pull_request_target` support, GitLab or other CI systems, a hosted service, comment threads per path, auto-commit of fixes, Bedrock narration in the CLI or comment, new analyses (the diff reuses existing results), changing graph or scoring values.
Constraints: `.kiro/steering/cli-and-pr-bot.md` (shared values), `.kiro/steering/safety.md` (read-only, no real secrets, no live cloud, uploads in memory), `.kiro/steering/structure.md` (apps import the engine only through `@hauntedcloud/engine`; the engine never imports from `apps/*`; no Halloween names in engine, CLI or action code, only in `docs/` and the demo text), `.kiro/steering/tech.md` (TypeScript strict, Node 20+, Vitest, fast-check, same engine code in Node and browser, no `fs` in `packages/engine/src`, `commander` and `chalk` for the CLI, `@actions/core` and `@actions/github` for the action), `.kiro/steering/remediation.md` (validation by reachability, diff and snippet modes), `.kiro/steering/detection-coverage.md` (labels such as "first seen at step N of M", silent steps), `.kiro/steering/haunted-houses.md` (the three houses) and the earlier specs (`attack-paths`, `blast-radius`, `detection-coverage`, `iac-parsers`, `remediation-loop`, `analyst-view`).
## Glossary
- **Plan, Change Report, New Path, Closed Path, Fail Condition**: as defined in `cli-and-pr-bot.md`.
- **Base** and **Head**: the plan before and after the change under review.
- **Sticky Comment**: the one PR comment the action owns, found by its marker and edited on every run.
- **Evidence Location**: the `{ file, line }` of an edge's evidence, where `line >= 1` means known (`graph-model.md`, unknown-line convention).
- **Newly Reachable Jewel**: a crown jewel the internet reaches in head and not in base.
- **Silenced Step**: a step of a path present in both plans that is logged in base and not logged in head.
## Requirements
### Requirement 1: Plan-to-scan pipeline in the engine
**User Story:** As a maintainer, I want one tested function that turns plan text into a scan result, so that the web app, the CLI and the action cannot disagree.
#### Acceptance Criteria
1. THE engine SHALL export `loadPlanScan(input)` from `@hauntedcloud/engine`, taking the plan text or object, a label, optional `.tf` source files and optional `requiredAccess`, and returning either `{ ok: true, scan, resources, diagnostics }` or `{ ok: false, diagnostics }`. It SHALL never throw on bad input.
2. THE function SHALL use `terraformPlanSource`, `mapAndLink` and `scan` exactly as `analyst-view` `loadPlan` does, and `apps/web/src/analyst/load.ts` SHALL be changed to call it. THE analyst view unit tests and the Playwright tests (`npm run test:e2e`) SHALL pass unchanged after the move (no test file edited to make them pass).
3. THE function SHALL be pure (no `fs`, no network, no clock) and SHALL honour `MAX_FILE_BYTES`.
4. FOR the same input, THE result SHALL be identical in Node and in the browser, array order included.
### Requirement 2: Change report (`diffScans`)
**User Story:** As a reviewer, I want to know what a change does to attack paths, so that I can decide whether to merge.
#### Acceptance Criteria
1. THE engine SHALL export `diffScans(base, head)` returning a `ChangeReport` (Zod schema and type, exported) with: `newEntryPoints`, `closedEntryPoints`, `newlyReachableJewels`, `noLongerReachableJewels`, `newPaths`, `closedPaths`, `keptPaths`, `silencedSteps`, `restoredSteps`, and `counts` for each.
2. IT SHALL compare by reachability, as remediation validation does (`remediation.md`, "Validation result"): entry points and reachable crown jewels from `internet` over the graph, not by listed-path equality alone.
3. A head path SHALL be new only when at least one of its steps (node pair and edge kind, `nodes[i]`, `nodes[i+1]`, `edgeKinds[i]`) is not an edge of the base graph. A base path SHALL be closed only when at least one of its steps is not an edge of the head graph. The top-k lists SHALL NOT decide it: a path whose steps all exist in both graphs is never reported as new or closed, whatever either list contains. Newly reachable crown jewels (Requirement 2.2) are reported separately, so a jewel that becomes reachable or sensitive through existing steps is still shown. WHEN a step kind changes while the node sequence stays (a reroute), THE report SHALL list the base entry as closed and the head entry as new.
4. EACH new path SHALL carry its risk, its steps, its detection summary (first seen step and total steps, silent steps, stealth) and the evidence locations of its steps. Each closed path SHALL carry the same data from base.
5. EACH changed detection result SHALL appear in `silencedSteps` (logged in base, not in head) or `restoredSteps` (the reverse), for steps of paths present in both plans, with the step's edge, the path key and the evidence location.
6. THE report SHALL list the changed edges (added and removed edge keys) and the changed required access, so the output can explain why.
7. THE result SHALL be deterministic: sets sorted with `compareStrings`, paths by risk descending then key.
8. THE function SHALL NOT read the network, the clock or random numbers, and SHALL NOT mutate its inputs.
9. A property test SHALL show `diffScans(x, x)` is empty (every list empty, every count 0) for the three houses and for generated graphs.
10. A property test SHALL show that for a house, a fix proposal and its patched scan (`proposeFixes`, `applyOps`, `rescanFixed`), `diffScans(before, after).closedPaths` equals the closed paths of the remediation validation of the same plan (same key set), and `newPaths` is empty when the validation has no `opens-path` flag.
11. A property test SHALL show the step rule: for generated base and head graphs and any top-k lists (including `kPathsPerJewel` 1), a path whose steps all exist in both graphs is never in `newPaths` or `closedPaths`; and a path with a step missing from the other graph always is (when listed).
12. A property test SHALL show symmetry: `closedPaths` of `diffScans(a, b)` equals `newPaths` of `diffScans(b, a)` (as key sets), and the same for entry points and jewels.
### Requirement 3: CLI `haunted scan`
**User Story:** As an engineer, I want to run one command on my plan and see the risk, so that I can use it before opening a PR.
#### Acceptance Criteria
1. `haunted scan <plan.json> [--tf <dir>]` SHALL read the plan, and, WHEN `--tf` is given, read every `.tf` file under that directory (non-recursive into `.terraform`, `.git`, `node_modules`) as source files. File reading happens in `apps/cli` only.
2. THE default (human) output SHALL show, in this order: a header with the file name and counts; the entry points; the top attack paths (up to 5, `--top N` to change) each with risk score, node sequence and detection label "first seen at step N of M" (or "never logged"); the choke point; the minimal fix set with its cost; WHEN `--tf` is given, the diff of each fix in unified diff form, else the snippet; the residual steps with their mitigations.
3. WHEN a fix needs a parameter, THE output SHALL show the snippet with the placeholder and say that a value is needed; it SHALL NOT invent one.
4. WHEN the plan has no attack path, THE output SHALL say so and exit `0`.
5. WHEN a plan has loader diagnostics, THE output SHALL list them after the main output (errors first); an invalid plan SHALL print the diagnostics and exit `2`.
6. THE CLI SHALL use only the public API of `@hauntedcloud/engine`, and SHALL NOT read environment variables for credentials, call AWS, or run `terraform`.
7. Colour (`chalk`) SHALL be off when stdout is not a TTY, when `NO_COLOR` is set, or with `--no-color`; the golden files SHALL use no colour.
### Requirement 4: CLI `haunted diff`
**User Story:** As a reviewer, I want to see what a change does to the attack surface, so that I do not read a whole plan diff.
#### Acceptance Criteria
1. `haunted diff --base <plan.json> --head <plan.json> [--tf <dir>]` SHALL scan both plans and print the `ChangeReport`: new entry points, crown jewels newly reachable, new attack paths (node sequence, risk, detection label), closed paths, and detection changes (steps that became silent or logged).
2. WHEN `--tf` is given, new paths SHALL also show the suggested fix diffs for the head plan; otherwise snippets. The fix selection is the one in `cli-and-pr-bot.md` ("Fixes in a change"): a fix on a step the change added that closes all new paths first ("Fix this PR's change"), then the minimal fix set ("Existing risk on this route"); only the minimal fix set when no such fix exists. Paths show Terraform addresses, not node ids.
3. WHEN there is no change, THE output SHALL say "No change to attack paths" and exit `0`.
4. WHEN `--base` or `--head` is missing or unreadable, or a plan is invalid, THE command SHALL print the reason and exit `2`.
5. THE summary line SHALL follow the form "This change opens N new entry point(s) and M new attack path(s), and closes K." (numbers only, zero clauses dropped), produced by one engine function with a vocabulary object. THE CLI and `--markdown` use the plain vocabulary; the action uses its themed one ("This PR opens 1 new haunted door"), which lives in the shared `packages/theme` package, never in the engine and never inside one app.
### Requirement 5: Output formats
**User Story:** As a user, I want the same result as text, JSON, Markdown or SARIF.
#### Acceptance Criteria
1. `--json` SHALL print the full `ScanResult` for `scan` and `{ base, head, report }` for `diff`, as stable JSON (sorted keys, two-space indent, trailing newline). It SHALL NOT include source file text or any value flagged redacted.
2. `--markdown` SHALL print the body the action posts (Requirement 9), produced by the same engine renderer, with the plain vocabulary, minus the marker line when `--no-marker` is given.
3. `--sarif` SHALL print a SARIF 2.1.0 log with one result per attack path (for `diff`, one per new path), the rule, level, fingerprint, location and `relatedLocations` rules in `cli-and-pr-bot.md` (first step with a known file and line is the location, the other known steps are related locations; WHEN `--tf` is given, a step without a known line falls back to the start line of its resource block; a path that cannot be located at all is printed without `locations` and noted on stderr). Locations are relative paths with `/`, as `artifactLocation.uri` with `uriBaseId` `%SRCROOT%`.
4. THE tool name SHALL be `haunted`, the driver SHALL carry the engine version and the rule's help text, and the log SHALL contain no absolute path, timestamp or machine name.
5. NONE of the formats SHALL contain a secret value (the key and secret strings of the fixtures are the test).
6. Output goes to stdout; diagnostics and progress go to stderr, so `haunted scan --json > out.json` is valid JSON.
### Requirement 6: Exit codes and `--fail-on`
**User Story:** As a CI author, I want the build to fail only on the condition I chose.
#### Acceptance Criteria
1. EXIT codes SHALL be those in `cli-and-pr-bot.md`: `0`, `1`, `2`.
2. `--fail-on` SHALL accept `new-path`, `critical`, `high`, `never`, with the defaults, the severity definition (never the risk score) and the `scan` restriction in `cli-and-pr-bot.md`. An unknown value SHALL exit `2` and list the valid ones.
3. `--min-risk <0-100>` SHALL behave as in `cli-and-pr-bot.md`: it filters the paths that count and that are shown, never severity, EVERY filtered output (human, markdown, SARIF) SHALL state how many paths were hidden with the exact text `N path(s) below risk M not shown` (for example "3 paths below risk 40 not shown") and print nothing when none were hidden, and is rejected with exit `2` when not an integer from 0 to 100. THE `--json` output SHALL NOT be filtered, and it SHALL carry a `severities` object (path id to `critical` or `high`) next to the scan.
4. EVERY path in the human, markdown and SARIF outputs SHALL show its severity (`critical` or `high`) next to the risk score.
5. THE fail condition SHALL be evaluated on the same paths the human output lists (after `--min-risk`), and a failing run SHALL still print the full output before exiting `1`.
6. IN `--watch` mode, the exit code applies to the last run when the process ends; the process otherwise keeps running.
### Requirement 7: `--watch`
**User Story:** As an engineer editing Terraform, I want results to refresh when files change.
#### Acceptance Criteria
1. `--watch` SHALL re-run the command when any input file (plan files and `.tf` files under `--tf`) changes, debounced (250 ms), using `fs.watch` or a small polling fallback; it SHALL add no dependency beyond `commander` and `chalk` unless the design justifies one.
2. EACH run SHALL clear the screen only when stdout is a TTY, and SHALL print a timestamp line to stderr only.
3. A run that fails (invalid plan, partly written file) SHALL print the diagnostics and keep watching; it SHALL NOT exit.
4. Overlapping runs SHALL NOT happen: a change during a run schedules exactly one more run after it.
5. `--watch` with `--json`, `--markdown` or `--sarif` SHALL print each result in full, separated by a newline.
6. SIGINT SHALL stop the watcher and exit with the code of the last run.
### Requirement 8: GitHub Action inputs and safety
**User Story:** As a repository owner, I want to add the bot with a few lines and minimal permissions.
#### Acceptance Criteria
1. `apps/action/action.yml` SHALL declare `runs.using: node20`, `main: dist/index.js`, and these inputs: `base-plan` (required), `head-plan` (required), `tf-dir` (optional), `fail-on` (`new-path` default, `critical`, `high`, `never`), `min-risk` (optional), `comment` (`sticky` default, `summary`, `off`), `sarif-output` (optional path to write a SARIF file) and `github-token` (default `${{ github.token }}`).
2. THE action SHALL NOT run `terraform`, SHALL NOT read or require AWS credentials, SHALL NOT use `pull_request_target` logic, and SHALL make no network call other than the GitHub API for the comment.
3. `dist/` SHALL be committed, built by `ncc` or an equivalent bundler from `apps/action/src`, with the engine bundled in. A CI job SHALL run `npm run build -w apps/action` and then `git diff --exit-code apps/action/dist`, failing when `dist/` differs from the committed files, and a Vitest test in `apps/action/test` SHALL do the same locally: it rebuilds into a temporary directory from `apps/action/src` with the same `ncc` command and fails when the result differs from the committed `apps/action/dist`. THE bundle SHALL NOT contain fixtures or any secret-like value (the fake fixture keys included), and `npm run secret-scan` SHALL cover `apps/action/dist`.
4. THE action SHALL document and use only `contents: read` and `pull-requests: write` (and `security-events: write` for the optional SARIF upload step, which is a separate workflow step using `github/codeql-action/upload-sarif`, not code in the action).
5. WHEN an input file is missing or invalid, THE action SHALL fail the step with a message naming the input and exit via `core.setFailed`, and SHALL NOT post a comment.
6. THE action SHALL set outputs `new-paths`, `closed-paths`, `new-entry-points`, `critical` (counts) and `failed` (`true` or `false`).
7. IT SHALL never print a secret value in the job log, comment, summary or SARIF.
### Requirement 9: Sticky PR comment
**User Story:** As a reviewer, I want one comment that always shows the current state of the PR.
#### Acceptance Criteria
1. WHEN `comment` is `sticky`, THE action SHALL post exactly ONE comment per pull request: it lists the PR's issue comments, finds the one whose body starts with the marker, and updates it; it SHALL create one only when none exists, and SHALL NEVER create a second one while one exists, including when there are more than 100 comments (it pages through them).
2. IF several marker comments exist (a race or an older run), THE action SHALL update the oldest and leave the others untouched; it SHALL NOT delete comments.
3. THE body SHALL contain, in order: the marker, a heading, the summary line (Requirement 4.5, for example "This PR opens 1 new haunted door"), the line "New crown jewels at risk: <addresses>" when jewels are newly reachable, a table of new and closed paths (status, risk, path as `a → b → c`, detection label), a Mermaid diagram of the new paths, the suggested fixes ("Fix this PR's change" then "Existing risk on this route", or the minimal fix set alone; diff when `tf-dir` is given, snippet otherwise, each inside a collapsible `<details>`), the detection changes, and a footer with the engine version.
4. WHEN there is no change, THE comment SHALL say "No change to attack paths" and still be posted or updated (so a path that was fixed in a later push clears the old warning).
5. THE Mermaid diagram SHALL use `flowchart LR`, node ids `n0`, `n1`, ... with labels escaped and quoted (no raw `"`, `<`, `>`, `[`, `]`, `|`, backtick or newline from resource names), the entry points styled as doors and crown jewels as jewels with `classDef`, at most 5 new paths and 30 nodes, and a note when it was cut. A test SHALL render a hostile resource name and check the output has no injection.
6. THE body SHALL stay within the size limit in `cli-and-pr-bot.md`, truncating as described there, and SHALL be a pure function of the `ChangeReport` and the options (snapshot-tested).
7. WHEN `comment` is `summary`, THE same body SHALL be written to `$GITHUB_STEP_SUMMARY` and no comment is posted. WHEN `comment` is `off`, neither.
8. WHEN the event is not a pull request (no PR number), THE action SHALL write the summary instead of failing.
9. WHEN the token cannot write (a 403 or the fork PR case), THE action SHALL write the body to the job summary, log a notice that explains why, and continue; the fail condition still decides the exit.
10. THE GitHub client SHALL be an interface (`listComments`, `createComment`, `updateComment`) so the logic is tested with a mock.
### Requirement 10: SARIF in the action
**User Story:** As a security lead, I want new paths in the code scanning tab.
#### Acceptance Criteria
1. WHEN `sarif-output` is set, THE action SHALL write a SARIF 2.1.0 file with one result per new path that has a location (Requirement 5.3, using `tf-dir` for the fallback), and set the output `sarif-file`. A path with no location SHALL be left out, and the job summary SHALL say why; when none has a location, no file is written and `sarif-file` is empty.
2. THE upload SHALL stay optional and off by default. THE docs SHALL show the `github/codeql-action/upload-sarif` step with `security-events: write`, and SHALL state that code scanning on private repositories needs GitHub Advanced Security (GitHub Code Security) and is free on public repositories, and that the sticky comment works without it.
3. THE file SHALL validate against the official SARIF 2.1.0 JSON schema (a copy of the schema file is committed in `packages/engine/test/report/schemas/` with its source URL and date in `SOURCE.md`).
### Requirement 11: `docs/PR_BOT.md`
**User Story:** As a user, I want to copy a workflow that works.
#### Acceptance Criteria
1. THE document SHALL contain a complete example workflow on `pull_request` with `permissions: contents: read, pull-requests: write`, that: checks out base and head, runs `terraform init -backend=false`, `terraform plan -out` and `terraform show -json` for both, and calls the action. It SHALL say that the plan needs no cloud account when providers are mocked or the plan is made with `-refresh=false` on static values, and that a plan that needs credentials must run in a separate trusted job (the action never needs them).
2. IT SHALL include an offline variant that uses the committed fixture plans (`fixtures/haunted-houses/asylum/plan.json` and the demo head plan) with no Terraform and no AWS.
3. IT SHALL document fork PRs: use `pull_request`; the token is read-only so the bot writes the job summary instead of a comment; and warn: never use `pull_request_target` with a checkout of the PR's code.
4. IT SHALL document the inputs, outputs, exit codes, `--fail-on`, SARIF upload, the sticky comment and its marker, and the limits (comment size, Mermaid cut).
5. A test SHALL extract the YAML blocks from the document and parse them, and check that every `uses:` input name exists in `action.yml`.
### Requirement 12: Demo script
**User Story:** As the team, I want a real PR with a real bot comment for the video.
#### Acceptance Criteria
1. `scripts/demo-pr.mjs` (documented in `docs/PR_BOT.md`) SHALL create a branch `demo/asylum-extra-door`, copy the asylum fixture `main.tf` into `demo/asylum-extra-door/`, generate its `plan.json` offline (Terraform plan only), and record the base house in `demo/asylum-extra-door/BASE`, with exactly one extra internet-facing resource that opens at least one new attack path to a crown jewel, using only fake values, and the "INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY" header.
2. THE script SHALL ONLY run local git commands (`checkout -b`, `add`, `commit`); it SHALL NOT push, open a PR or call any network service; it SHALL print the next commands for the user to run. It SHALL refuse to run with a dirty working tree, and SHALL NOT overwrite an existing branch.
3. THE extra door SHALL be added to both `main.tf` and `plan.json` consistently, and a test SHALL scan the base and head with `diffScans` and assert at least one new entry point and one new attack path, and that the base equals the asylum fixture.
4. THE added resource SHALL NOT be added to `fixtures/haunted-houses/asylum` (the answer key and snapshots stay unchanged), and `demo/` SHALL be ignored by `fixtures:validate`.
5. THE repository SHALL contain `.github/workflows/haunted-pr.yml`, triggered by `pull_request` with `paths: fixtures/haunted-houses/**/*.tf` and `demo/**/*.tf` (never `pull_request_target`), with `permissions: contents: read, pull-requests: write`. IT SHALL generate `plan.json` for the base and the head checkouts offline, with the same approach as `npm run fixtures:plan` (`hashicorp/setup-terraform`, fake credentials in the environment, `-backend=false`, `-refresh=false`, skip flags for provider credential and metadata checks, `terraform plan` and `terraform show -json` only, never `apply`), then call the action with `fail-on: new-path`, so the demo PR shows a failing check next to the comment (the demo PR is never merged). THE changed directory is found from the changed `.tf` paths, and its base is the same directory at the base commit or the house named in its `BASE` file; the action is used from the base checkout, never from the PR. `docs/PR_BOT.md` SHALL state that the action itself never runs Terraform and that only this demo workflow does, and that the fake credentials are placeholders that no cloud accepts.
### Requirement 13: Tests and quality gates
**User Story:** As a maintainer, I want confidence that output does not drift and the bot does not misbehave.
#### Acceptance Criteria
1. GOLDEN: for each of `manor`, `asylum` and `possessed-lab`, `haunted scan` in `human`, `json`, `markdown` and `sarif` (with and without `--tf`) SHALL match a committed golden file in `apps/cli/test/golden/`; `haunted diff` SHALL have goldens for (house, house) (no change), (house before fix, house after fix) and (asylum, demo head). A script `npm run goldens -w apps/cli` regenerates them; tests never write them.
2. EXIT CODES: a table test SHALL cover every combination of command, `--fail-on` value (`new-path`, `critical`, `high`, `never`), `--min-risk` (none, below, above the path score) and outcome (path present or absent, certain or conditional, new path or not), plus invalid flags and files, with the expected code.
3. NO SECRETS: every golden output SHALL be searched for the fake keys and secret strings of the fixtures and the sensitive values of `plan.json` (must be absent).
4. ACTION: comment rendering snapshots for: no change, one new path, many new paths (cut), a closed path only, a silenced step, and a hostile name; sticky-update tests with a mock client for: first run creates, second run updates, 150 comments before the marker one, two marker comments, a 403 on create and on update, and a non-PR event.
5. SARIF: every SARIF output in the goldens and from the action SHALL validate against the committed 2.1.0 schema (`ajv` in tests only).
6. Requirement 2's property tests (no-change, remediation agreement, symmetry) and a determinism test (shuffled resource order gives identical `ChangeReport`).
7. THE CLI and the action SHALL contain no deep import of the engine (an ESLint `no-restricted-imports` rule and a test that scans the source).
8. A built-CLI smoke test SHALL run `node apps/cli/dist/haunted.js scan fixtures/haunted-houses/manor/plan.json` and check the exit code and the first lines.
9. `npm test`, `npm run lint` and `npm run secret-scan` SHALL pass.
10. SECRET SCAN COVERAGE: `scripts/secret-scan.mjs` SHALL scan `apps/action/dist` (whatever the file size) and `demo/`, and SHALL still skip other build output and `node_modules`. A test in `apps/action/test/secret-scan.test.ts` SHALL show that the real `apps/action/dist/index.js` is in the scanned file list (`--list`), and that a secret-like value planted in a temporary copy of `apps/action/dist` and of `demo/` is flagged (exit 1, value not printed in full). The bundle SHALL NOT contain any secret-like value or the fake fixture keys, and fixtures SHALL NOT be bundled into the action (`dist.test.ts`).
### Requirement 14: Shared theme package
**User Story:** As a maintainer, I want each themed word to exist once, so that the game and the PR bot never disagree and the engine stays free of Halloween names.
#### Acceptance Criteria
1. THE repository SHALL contain `packages/theme` (`@hauntedcloud/theme`, workspace package, TypeScript strict, source exported like the engine) that holds `THEME`, `ConceptId`, `ThemeEntry` and `THEMED_WORDS` (moved from `apps/web/src/game/theme.ts` without changing a word, icon id, label or meaning) and `HAUNTED_VOCABULARY`.
2. `HAUNTED_VOCABULARY` SHALL be built from the `THEME` table (entry point from `entryPoint`, attack path from `attackPath`, crown jewel from `crownJewel`, plus the word for "PR"), never from a second copy of the words. Its type is the engine's `Vocabulary`, imported as a type only.
3. `apps/web/src/game/theme.ts` SHALL become a re-export of `@hauntedcloud/theme` so existing imports and tests keep working; the maze game and analyst view tests SHALL pass unchanged.
4. `apps/action` SHALL import `HAUNTED_VOCABULARY` from `@hauntedcloud/theme`. The CLI SHALL NOT import it (it uses `PLAIN_VOCABULARY`). The engine SHALL NOT import it. Apps SHALL NOT import each other.
5. THE existing wording test SHALL be kept and extended: no themed word from `THEMED_WORDS` appears in `packages/engine/src`, `apps/cli/src` or any file outside `packages/theme/src`, `docs/`, `.kiro/`, the web UI layer files that the current test already allows, `apps/action/test` snapshots (themed text is expected there), and the demo text; the test lists its allowed locations explicitly.
6. THE theme package SHALL be bundled into the action's `dist/`.
7. `structure.md` and `game-design.md` SHALL be updated to say that the mapping lives in `packages/theme/src/theme.ts` (re-exported by `apps/web/src/game/theme.ts`), in the same change.