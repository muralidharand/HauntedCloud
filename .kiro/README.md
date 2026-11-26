# A judge's map of `.kiro/`

Read this in about three minutes. The full story, with dates and commits, is in [docs/KIRO_USAGE.md](../docs/KIRO_USAGE.md). Statuses were checked against the code and tests on 2026-11-26.

**How the work went.** Each spec follows the same order: steering file first (shared names and numbers), then requirements, design and tasks, each reviewed before code, then implementation task by task. Tests read the steering files, so code and steering cannot drift. Every `design.md` ends with a "Revisions after implementation" section that says where the build differs from the plan and why. Every `tasks.md` is true: a checked box is done, and a skipped optional task says "Deferred" and why.

## Specs, in build order

| # | Spec | Goal | Key decisions | Notable review catches | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `security-graph` | The shared graph model, builder and `scan()` | One weight table; strict and lenient builds; deterministic output | Design said `multi: false` but needs several edge kinds per pair (now `MultiDirectedGraph`); determinism property used a subset of resources; missing relationship target aborted the scan | Done |
| 2 | `iac-parsers` | Terraform plan JSON to graph, with IAM evaluation | Unknown never counts as safe; edge `confidence`; literal ARNs | Sensitivity rule had no code; RDS probe rule changed one answer key (approved first) | Done for Terraform plan. HCL, CloudFormation, IAM JSON loaders deferred |
| 3 | `haunted-houses` | Three fixtures (Manor, Asylum, Possessed Lab) with hand-written answer keys | Keys are the contract; code is never tuned to match a key | Keys were frozen and checked by every later spec | Done |
| 4 | `attack-paths` | Entry points, ranked paths, risk score | Yen's k-shortest on weight (+1 conditional); all constants in one module | `npm run snapshots` was a script that did nothing; Lab vulnerability was a tag, not a finding; own property was wrong on a later seed | Done |
| 5 | `analyst-view` | The plain graph view in the browser | UI never computes security results | Engine functions added instead of UI logic; Playwright MCP found an empty graph (container height 0) | Done |
| 6 | `blast-radius` | Blast radius, choke points, minimal fix set, leak simulation | Fix set is a min-cut over the whole graph; `requiredAccess` is never cut | User caught that top-k paths could call a cloud safe; Lab cut differed from its key, so the key stayed and access was declared; a role with `AdministratorAccess` attached by ARN had no permissions in the graph | Done |
| 7 | `remediation-loop` | Detect, Trace, Defend, Validate: fix as diff, re-scan proves it | Validate by reachability, not path lists; approval needs a current check | Requirement 12.4 rewritten when the engine did not flag the admin PassRole case; `coverage.md` lists every requirement as covered, partly or not done | Done. 8 generators; `finding` selection, split-diff editor, `.tf` upload deferred |
| 8 | `maze-game` | Phaser maze generated from the graph; play the attacker | Rules over engine data only; every value in `game-design.md` | Admin key rule first written from an assumption; mutation runs found a self-referencing oracle and a script that counted build failures as passes | Done. Exorcist mode, leaderboard deferred |
| 9 | `detection-coverage` | "Can your logs see the ghost?": per-step logged, stealth, visibility fixes | `false` only when the AWS docs prove it; otherwise `null` | Bedrock row changed after re-checking the docs; property 21 failed on a random seed (a data selector narrowed management events) | Done |
| 10 | `cli-and-pr-bot` | `haunted scan/diff`, sticky PR comment, SARIF | Reports and diff live in the engine; severity is never a score threshold | Comment layout and SARIF locations fixed at a review stop; committed `dist` checked in CI | Done. Demo PR is made by the user |
| 11 | `lantern-traps` | Decoy secret with a wired alarm, proven by the detection rules | A trap no log can see is rejected | Property tests found three engine defects unit tests missed; new `already-covered` rejection decided with the user | Required path done. Bucket, access key, CLI listing deferred |
| 12 | `game-feel` | Keyboard fix, tips, motion, ambience, sound | Model is never edited; animations only read it | Old keyboard test passed because it called `.focus()`; first vignette failed contrast | Done, including optional ambience and sound |

## Steering (`.kiro/steering/`)

| File | Inclusion | Purpose |
| --- | --- | --- |
| `product.md` | always | What is built, deferred and out of scope |
| `tech.md` | always | Stack, versions, test suites, commands |
| `structure.md` | always | Repository layout and naming |
| `safety.md` | always | Read-only, no real secrets, fixtures never applied |
| `graph-model.md` | fileMatch (engine, game, analyst) | Node, edge and analysis vocabulary, required properties 1 to 6 |
| `iac-parsing.md` | fileMatch (parsers, fixtures) | Plan JSON facts, ARN synthesis, IAM evaluation order |
| `haunted-houses.md` | fileMatch (fixtures, engine tests) | Rules for the fixtures and their answer keys |
| `risk-scoring.md` | fileMatch (analysis, scoring) | Path ranking and risk formulas, all constants |
| `security-rules.md` | fileMatch (analysis, remediation) | Fix cost rubric FC-1 to FC-15, exposure findings |
| `remediation.md` | fileMatch (remediation, analyst) | Generators, parameters, validation result, properties 12 to 16 |
| `detection-coverage.md` | fileMatch (detection, remediation, UI) | Log sources, the `false` versus `null` rule, verified mapping table, properties 17 to 22 |
| `decoys.md` | fileMatch (remediation, decoys, UI) | Decoy kinds, alarm wiring, verified facts, properties 23 to 29 |
| `game-design.md` | fileMatch (game, analyst) | Maze values, colours, motion, wording |
| `cli-and-pr-bot.md` | fileMatch (cli, action, diff, report) | Exit codes, severity, SARIF shape, comment limits |

## Hooks (`.kiro/hooks/`, one file each)

| Hook | Automates |
| --- | --- |
| `engine-property-tests-on-save` | On saving engine analysis, graph, scoring, remediation, detection, decoy or parser code, runs only the tests named after that file (about 6 to 14 s instead of the 40 to 60 s of the full engine suite) |
| `refresh-fixture-snapshots` | On saving a house's `.tf` or `.json`, rewrites the engine-owned fields of each answer key |
| `secret-scan-new-files` | On creating any file, runs the secret scan |

None of the three has been recorded firing inside Kiro yet; each command was run by hand. A fourth hook (`test-rule-on-save`) was deleted because the rule layer it targeted was never built. Details in [docs/HOOKS.md](../docs/HOOKS.md).

## MCP servers (`.kiro/settings/mcp.json`)

| Server | What it verified |
| --- | --- |
| `aws-docs` | IAM action names of the escalation patterns; ten AWS managed policy documents; every row of the detection mapping table (with date and URL); the EventBridge, CloudTrail and Secrets Manager facts behind the decoys |
| `playwright` | Drove the real UI: found the empty graph, a maze crash on two-cell routes, fog that leaked corridors, the lost keyboard focus; recorded the README GIFs |
| `github` | Configured, disabled, not used |

## Workflow runs and their stops

Run logs and reports are in `.agents/tasks/`.

| Run | Stops |
| --- | --- |
| `detection-coverage` | Hard stop after task 4 (mapping table), after task 8 (hand-derived keys, two changes requested), after task 16 (final report) |
| `cli-and-pr-bot` | After the design (twice, five and four decisions), conditional stop at task 3.8 (did not fire), hard stop after task 9 (rendered comment reviewed), final report |
| `lantern-traps` | Hard stop after task 2 (lab key), a question during task 10 (`already-covered`), hard stop at the final report |
| `game-feel` | One review per phase: P1 screenshots, P2 GIFs, final check |

Specs 1 to 8 are recorded in `docs/KIRO_USAGE.md` as spec-mode sessions with a review after each phase; no workflow run log exists for them.
