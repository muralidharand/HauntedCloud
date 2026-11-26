# How Kiro was used to build HauntedCloud

> Fill this in AS YOU GO (a few lines per day). Judges read it to score Technological Implementation. At the end, turn it into the Devpost "How Kiro was used" write-up.

## Where Kiro surprised me
Seven things that went differently from what I expected, each recorded in detail further down.

1. **Property tests found two engine defects in the decoy feature that every unit test missed.** The name-collision check skipped every secret carrying the decoy tag, so a tagged real secret could match a new decoy's ARN pattern, give the holder a real path to it, and still be marked `ready`. And a holder with read and write on the decoy, under a trail that records only `ReadOnly` events, was marked `ready` while the re-scan said the touch was not logged. A decoy that opens a path or promises detection it cannot prove would defeat its purpose. ([`lantern-traps`](../.kiro/specs/lantern-traps/), [`7be8f76`](https://github.com/muralidharand/HauntedCloud/commit/7be8f76); details under "Property-based testing")
2. **The engine found a cheaper Possessed Lab fix than my hand-written answer key.** Narrowing the ECS task role's two reads cut the routes at total cost 4, against 5 for the key. I stopped instead of editing the key. The legacy app needs those reads, so they became declared `requiredAccess` that the fix set never cuts, and the house README shows both costs. ([`blast-radius`](../.kiro/specs/blast-radius/), [`ec62e30`](https://github.com/muralidharand/HauntedCloud/commit/ec62e30))
3. **Measuring beat assuming, twice.** The attack-paths spec promised public snapshots from a plan (the provider cannot set group `all`), a vulnerability that was only a tag, and an `npm run snapshots` that was a script name doing nothing; the tasks found all three. Later, `vitest related` turned out to pick 42 of 48 test files for any edit (about 34 s, the full suite), so the test hook now picks the tests named after the saved file (6 to 14 s). ([`attack-paths`](../.kiro/specs/attack-paths/), [`d7ddc6b`](https://github.com/muralidharand/HauntedCloud/commit/d7ddc6b))
4. **Mutation testing caught a test whose oracle called the code under test.** The end-to-end mutation "reveal two corridors away" survived because the oracle used the same `revealed()` function, so mutating the code changed the oracle too. A second finding: the mutation script counted a failed build as "no test caught it". Both were fixed. ([`maze-game`](../.kiro/specs/maze-game/), [`af809e3`](https://github.com/muralidharand/HauntedCloud/commit/af809e3))
5. **The AWS Documentation MCP check would not let me guess.** Rows the docs could not settle stayed `null` instead of `false` (for example `assume` on a single-region trail), and re-reading the Bedrock page moved that row from `none` to `false only`, which changed Possessed Lab stealth from 0.25 to 0.5. ([`detection-coverage`](../.kiro/specs/detection-coverage/), [`afc30f9`](https://github.com/muralidharand/HauntedCloud/commit/afc30f9))
6. **Steering files first, then tests that read them.** The default weight table in `graph-model.md` is parsed by a unit test and compared with `weights.ts`; the maze constants table in `game-design.md` is parsed by `constants.test.ts`; the fix cost rubric and the detection mapping table are checked the same way. When code and steering disagree, a test fails. ([`154b7cd`](https://github.com/muralidharand/HauntedCloud/commit/154b7cd), [`2ca9d6f`](https://github.com/muralidharand/HauntedCloud/commit/2ca9d6f); [steering](../.kiro/steering/))

7. **Checking the spec against the real generated plans found six missing resource types.** The first type list of `iac-parsers` had none of `aws_ecs_service`, `aws_ecs_task_definition`, `aws_dynamodb_table`, `aws_iam_openid_connect_provider`, `aws_lb_target_group` and `aws_lb_listener`, and the Possessed Lab plan needs all six. Requirement 4.1 records them as "types added after checking the committed plans", and all six are now in `type-map.ts`. The same spec fixed the glob matcher's worst case as a requirement (O(pattern x input), no exponential backtracking, Requirement 8.6) and tests it with a pathological pattern on a 20,000-character input. ([`iac-parsers`](../.kiro/specs/iac-parsers/requirements.md), [`154b7cd`](https://github.com/muralidharand/HauntedCloud/commit/154b7cd))

## Summary (write last)
_Draft after Spec 1:_ Kiro generated the `security-graph` spec (requirements, design, tasks) from one prompt and the `graph-model.md` steering file, I reviewed each phase and corrected it, and then Kiro implemented all 13 tasks with tests. Reviewing the spec before any code existed fixed several design mistakes cheaply. Finish this paragraph when the later specs are done.

## Kiro surfaces used
| Surface | Used for | How it differed |
| --- | --- | --- |
| Kiro IDE | Main development, specs, hooks | Spec 1 (`security-graph`) was written and implemented here, in spec mode with a review step after each phase. |
| Kiro CLI | | |
| Kiro Web | | |
| Kiro Crew | Parallel agents on separate specs (parsers / rules / game) | |

## Spec-driven development
- Specs created (in order): security-graph, iac-parsers, haunted-houses, attack-paths, blast-radius, security-rules, remediation-loop, maze-game, app-shell, detection-coverage, lantern-traps, crypt-keeper-narrator, cli-and-pr-bot.
- How I structured them: _one spec per engine module, data model first so every later spec shares one vocabulary._
- Spec 1 (`security-graph`) output: `.kiro/specs/security-graph/` has `requirements.md` (EARS), `design.md` (Mermaid diagrams, zod code, test plan) and `tasks.md` (13 tasks, each linked to requirements). Everything was generated by Kiro, then refined through two review rounds.
- Spec vs vibe coding comparison: the review rounds caught problems before any code existed:
  - The first design said the graph would be `multi: false` while also needing several edge kinds between one node pair. Fixed in the design.
  - The first determinism property used a subset of the resources, which changes the graph and proves nothing. Changed to a full permutation with inner lists shuffled.
  - `mergeSources` silently dropped duplicate addresses. Changed to keep every resource and report each collision.
  - A missing relationship target aborted the whole scan. Added strict mode (tests) and lenient mode with warnings (`scan()`).
  - Edge weights defaulted to 1, which would make path ranking count hops. Replaced with one per-kind weight table.
  - Still caught in code, not in the spec: graphology's `DirectedGraph` rejects `multi: true`; the unit tests failed on it and the code now uses `MultiDirectedGraph`. The design was updated to match.

## Steering docs
| File | Mode | Biggest impact |
| --- | --- | --- |
| product.md / tech.md / structure.md | always | |
| graph-model.md | fileMatch (engine, game) | Spec 1 follows it exactly. I extended it first (default weight table, sensitivity on all node types, line 0 = unknown, pins by node id or address) so later specs reuse the same values. A unit test reads the weight table from this file and compares it with `weights.ts`. |
| security-rules.md | fileMatch (rules, analysis) | |
| game-design.md | fileMatch (web game) | |
| safety.md | always | |

Strategy that made the biggest difference: update the steering file first, then the spec, then the code, so the vocabulary and numbers live in one place and a test can check the code against them.

## Agent hooks
| Hook | What it automated | Effect on the workflow |
| --- | --- | --- |
| test-rule-on-save (deleted 2026-11-26) | Would have run the rule tests; the rule layer was never built, so it could never fire | None |
| engine-property-tests-on-save | Changed on 2026-11-14 from the full engine suite to `node scripts/related-tests.mjs`, which runs only the tests of the edited file | A file with a same-named test runs in about 6 s (`fix-cost.ts`) to 14 s (`blast-radius.ts`, unit and property tests) instead of the whole suite (about 35 s then, 40 to 60 s measured on 2026-11-26). A file with no same-named test still runs the tests that import it, which is nearly all of them. See `docs/HOOKS.md`. I did not record the hook firing yet |
| refresh-fixture-snapshots | | |
| secret-scan-new-files | | |
| Document new rules (agent) | | |
| Kiro journal (agent) | | |

## Property-based testing
- Properties enabled so far (Spec 1, fast-check, 100 runs each, in `packages/engine/test/properties/`): determinism under a full permutation (strict and lenient mode, including warnings), every edge endpoint exists, exactly one internet node, unique and sorted ids and edges, strict and lenient agree when nothing is missing, JSON round trip is lossless (built graphs and arbitrary schema-valid graphs), graphology round trip. The analysis properties from graph-model.md (blast radius, attack paths, remediation) come with their specs.
- A bug PBT caught that unit tests missed: none yet in Spec 1. All properties passed on the first run, so I have no honest example to report. Fill this in when a later spec has one.
- Bugs found by property-based testing in `lantern-traps` (task 10, `packages/engine/test/properties/decoys.properties.test.ts`, generated variations of the three houses: trail states, admin holders, typed and colliding names, extra secrets, tagged non-decoy resources). Every unit test of the decoy generator passed before these runs.
  1. Property 23 (an accepted decoy never changes what is really reachable). Found: the name collision rule ignored every secret that carries the `hauntedcloud:decoy` tag. A tagged secret that fails the decoy shape check is a real secret for the scan, so a decoy given its name got an ARN pattern that also matched it. The holder gained a real path to that secret, and the suggestion still said `ready` (validation flagged `opens-path`). Fix: the collision rule checks every secret of the plan (`allSecretNames` in `decoys/names.ts`). The name suggestion still skips tagged secrets.
  2. Property 26 (an accepted proposal has its touch step recorded, and the pre-patch proof agrees with the full re-scan). Found: stage 1 of the proof read only the first edge from the holder to the decoy. An admin-equivalent holder has both `read` and `write` on the decoy. Under a trail that records only `ReadOnly` events, the write is not recorded. The step rule takes the least-logged edge, so the re-scan said "not logged" while stage 1 said `ready`. Fix: stage 1 scores the touch step with `stepLogged` over all holder-to-decoy edges (`decoys/proof.ts`).
  3. Property 27 (a second pass on the patched model gives no new suggestion for the covered step). Found a design gap, not a code slip: the engine offered a second ready decoy (`decoy_secret_<holder>_2`). Decided with the user: a new rejection reason `already-covered` (`decoys.md`, "Placement"). Only a recognised decoy that is recorded and wired counts; a tagged resource that fails the shape check never covers a route.

## MCP
- AWS Documentation MCP: verified the IAM action names of the escalation patterns (2026-11-12, recorded in `security-rules.md`), and on 2026-11-14 the policy documents of ten AWS managed policies for `parsers/iam/aws-managed.ts` (nine read in full, ReadOnlyAccess with 3229 actions compared by header, statement count, first and last actions). The MCP page also showed the policy version and edited time, which are kept next to each document.
- Playwright MCP: drove the real analyst view while building it. It found an empty graph that unit tests could not see (Cytoscape sets its container to `position: relative`, which collapsed an `absolute inset-0` container to height 0), and a missing favicon that would have failed a "no console errors" test. The permanent checks are in `apps/web/e2e/`.
- GitHub MCP: _e.g. PR bot, commit history for "Ghost of commits past"_

## Custom agents / Kiro powers
- _…_

## Spec 9a: analyst-view (first slice of app-shell)
- The requirements said the UI never computes security results, but the engine had no entry-point, crown-jewel or hop-distance functions yet. Instead of writing them in the UI, the spec's first task added `listEntryPoints`, `listCrownJewels` and `hopDistances` to the engine (definition in `graph-model.md` first), with property tests; the later attack-paths spec reuses them.
- Steering first again: the colour tokens and node type styles live in `game-design.md`; a test parses that table and compares it with `tokens.ts`, and a second test computes WCAG contrast for every pair.
- A spike task ran before any UI work to prove three risks (fixtures outside the app, Playwright importing engine source, Vercel monorepo settings). All three were cheap to settle, and the result is recorded at the top of `next.config.ts`.
- Mutation checks on the end-to-end tests (hide a node, leak the raw plan into a diagnostic, skip the error branch) were each caught by the matching Playwright test.
- Corrected during the work: jsdom 31 needs a newer Node than 22.14 (its undici uses zstd), so jsdom is pinned to 26.1.0.

## Spec 3: attack-paths
- Steering first, again: the exposure sources, the conditional-edge ranking, the parallel-edge collapse, the risk formulas and every constant are in `.kiro/steering/risk-scoring.md`; `scoring/constants.ts` is the only place the numbers live, and a test fails if one is defined anywhere else. Two answers I gave mid-spec (a `prod` tag is worth 0.5, below the crown jewel threshold; admin-port findings raise exploitability once per finding type) were written into steering before any code.
- The spec promised things the code could not do, and the tasks found them: public snapshots cannot come from a Terraform plan (the provider cannot set group `all`), the possessed-lab vulnerability was only a tag and never a finding, so the vulnerability raise would never have fired, and `npm run snapshots` was a script that did not exist and silently did nothing.
- The answer keys stayed the contract. Task 8 compares the engine with `expected.json` for every house found by listing the directory, and all three matched on the first run without editing a key. `npm run snapshots` rewrites only the three engine-owned fields and `--check` proves it changes nothing.
- A bug PBT caught, in my own property: I claimed that marking an edge conditional never changes a path's stored weight. It passed for a while and then failed on a later seed: with parallel edges, the flip changes which edge is the primary one. The property now checks what is true (single-edge steps keep their weight, the listed edges are unchanged, ranks never get easier) and the steering file says so.
- Mutation checks on the tests: adding 1 to every `totalWeight` failed 11 snapshot tests with a readable diff; turning the vulnerability raise into a lowering failed 3 properties; dropping conditional paths failed 5. All reverted and re-verified.
- Corrected during the work: a 1 second performance limit flaked when the whole suite ran in parallel; the test now takes the best of three runs against the 3 second product budget.
## Spec: blast-radius
- Steering first: the fix cost rubric (rules FC-1 to FC-15, each with the fix and the reason), the minimum-cost definition of the minimal fix set and the blast radius and leak simulation definitions went into `security-rules.md`, `haunted-houses.md` and `graph-model.md` before the design. A test parses the rubric table and fails if the code's rule list and the table differ.
- Spec review catch, from the requirements review (the user's correction, not Kiro's): a fix set computed from the listed attack paths only could declare a cloud safe while longer paths remained, because only the top 5 paths per jewel are listed. The requirement changed to a minimum-cost edge cut over the whole graph (max-flow / min-cut), and the property test checks reachability on the full graph with BFS, not on the listed paths.
- Property test: `minimalFixSet` is compared with a brute force over all subsets of steps on small generated graphs (cost, fewest steps, then the smallest sorted keys), no route to a jewel remains after the cut, and dropping any step of the set re-opens a route. A bug in my own brute force (an inverted flag) was caught by fast-check on the first run and shrunk to a graph with only self-loops.
- Mutation check: reversing the key order of the min-cut tie-break made 8 min-cut unit tests, 2 property tests and the Possessed Lab fixture test fail. A first attempt at a second mutation (the old admin probe) looked like it passed; the tool calls had run out of order. Redone one step at a time, the managed-policy test failed as it should, then the fix was restored.
- Required-access story: on the first run the Possessed Lab fix set differed from its answer key. Under the cost-first rule the engine found a cheaper cut (narrow the ECS task role's two reads: 4 edges, total cost 4) than the key (3 edges, total cost 5). I stopped, reported it instead of editing the key, and the decision was to keep the key: the legacy app needs those reads, so they are declared as `requiredAccess` in `expected.json`, the fix set never cuts them, and the README of the house explains it with the two numbers. All three keys stayed unchanged.
- Managed-policy gap, found in review: a role with `AdministratorAccess` attached by ARN had no permissions in the graph, so it would never be admin-equivalent. Fixed by pulling iac-parsers task 18.2 into the core path: `aws_iam_policy`, role and user policy attachments, `aws_iam_user`, and a bundled table of ten AWS managed policies (verified with the AWS Documentation MCP, date in the file header). An AWS managed policy not in the table gives a warning and `unknown:managed-policy`, never "no permissions". The admin probe changed from `*` to `iam:*` because the old probe called PowerUserAccess (a `NotAction` policy) admin-equivalent; a test caught it when I put the old probe back.
- Hook changed to related tests for speed: `vitest related` runs 42 of 48 test files for any edit (nearly every test imports `src/index`) and took about as long as the full suite, so the hook now picks the tests named after the edited file first (6 to 14 s) and uses `vitest related` or `--changed` only as fallbacks. Kiro passes the file path on STDIN; the field name is not documented, so the script searches the JSON and was tested by hand.
- Corrected during the work: the vitest timeout of the engine was raised to 30 s after the parallel full run exceeded the 5 s default in two tests that take 1 to 3 s alone.
- Deployment prepared, not deployed: a clean copy of the repository builds (`npm ci` 73 s, `npm run build` 28 s), import casing is Linux-safe, and `docs/DEPLOY.md` has the steps and checks. The live URL is not in the README yet.
## Spec 8: maze-game

- Steering first, again: every shared value of the maze (room cap, tile grid, ports, routing costs, bridge and tunnel rules, key rule, par and rating) went into `game-design.md` before the spec, and `constants.test.ts` parses that table, so code and steering cannot drift. When the grid was resized (compact rings, crop to the used area) the table was edited first and the test followed.
- Rules over engine data only: the maze never searches the graph. `collapseEdges`, `IAM_ADMIN_EQUIVALENT` and a new `rescanFixed` (sharing one function with `validateFixes`, pinned by a test) were exported from the engine instead of copying the collapse rule or the re-scan into the app.
- Corrections that mattered: the admin key rule was first written from an assumption (`escalate` edges); the user pointed out the real engine facts (`iam:admin-equivalent`, `pass-role`) and a test now pins the Asylum case. The free-coordinate ring layout was replaced by a tile-grid dungeon with routed corridors after the first spec review.
- Mutation results: the model suite kills 9 of 9 hand-written mutations (move against a corridor's direction, reveal two corridors away, a sealed corridor that can be entered, a cursed key on any identity, random room order, a dropped removed edge, par off by one, the same cell crossed twice, a bridge next to a port). The end-to-end suite kills 3 of 3 (reveal two away, enter a ward, no cursed key). The scripts are `apps/web/scripts/mutate.ps1` and `mutate-e2e.ps1`, with the model mutations in `mutations.json`.
- Testing the tests, correction 1: an end-to-end mutation ("reveal two corridors away") survived because the test's oracle called the same `revealed()` function it was meant to check, so mutating the code changed the oracle as well. The oracle was rewritten as an independent computation (entry points, visited rooms, rooms one corridor from the current room) and the mutation is now caught.
- Testing the tests, correction 2: the first end-to-end mutation run reported every mutation as "survived". Two of the mutated files no longer compiled, so the build failed, Playwright never ran, and the script read "no failures" as "no test caught it". The script now reports a failed build separately ("not a valid mutation") and only counts a mutation as caught when the build succeeded and tests failed; the invalid mutations were rewritten to compile.
- Mutation findings that changed code or tests: a crossing rule that no test exercised got a hand-built occupancy test, and two redundant checks (a port-used flag, a "bridge at a turn" check) were found to be equivalent mutants and removed or documented instead of being "tested". An interrupted mutation run once left a mutated file behind; a grep for the mutated text found it before it was committed.
- Layout compaction was driven by numbers, not taste: the Possessed Lab went from 87 x 79 tiles to 45 x 41 by (1) starting rings at the minimum step and growing only on a violation or a failed route, (2) turning each ring a quarter turn so linked rooms of neighbouring rings stand on different sides, and (3) sliding a colliding room along its ring before growing the ring. Each idea was measured on all three houses before it was kept; the first two attempts made the Lab larger (80 x 105) and were dropped.- Playwright MCP was used to look at the real maze while building; it exposed a crash on two-cell routes and a fog that leaked corridors through a 93 percent cover, neither visible in unit tests.
## Spec: detection-coverage ("Can your logs see the ghost?")
- Spec and steering first: `.kiro/steering/detection-coverage.md` holds every value (log sources, the `false` versus `null` rule, the verified mapping table with dates and URLs, labels, UI wording, properties 17 to 22). Requirements, design and tasks (16) were reviewed in three rounds before any code; the user's changes were taken into the steering file first (precise `false` / `null`, least-logged step rule, GuardDuty only as separate `alerts`).
- AWS Documentation MCP verification (every row has a date and URL in the code): 2026-11-18 for the whole table (VPC flow logs, API Gateway access logging, Lambda and Lambda URL CloudTrail pages, S3 / DynamoDB data events, Secrets Manager, IAM and STS, RDS Data API, Bedrock, GuardDuty IAM findings). Re-verification during the work (task 4.3, 2026-11-18): the Bedrock agent row was settled (`InvokeAgent` is a data event for `AWS::Bedrock::AgentAlias`: proves `false` only; steering and design updated first). IAM/STS global service events re-verified the same day (`cloudtrail-concepts.html`, `id_credentials_temp_region-endpoints.html`): `escalate` is `true` for a single-region trail in us-east-1 with global events on, `assume` stays `null` for single-region trails because STS regional endpoints are delivered only by the trail of that Region. The open questions (`runs-as` from EC2, ECS and Lambda, RDS, Lambda URL with a selector) stayed `null`: no page settles them.
- The Manor result came from the verified table and `main.tf`, not from a rule change: two of three steps are provably unlogged, `runs-as` stays unknown, so the Manor is "visibility unknown", not silent end to end. The keys are derived by hand (steering and schema first, a frozen snapshot of the old keys before the edit); the engine reproduced every value on its first run.
- Workflow run (one worker session, tasks in order; nothing ran in parallel): hard stop 1 after task 4 (mapping table and open questions), hard stop 2 after task 8 (hand-derived keys, user confirmed), checkpoints 7 and 11 passed without a stop. Redone or changed on the way: the Bedrock row (4.3), the IAM/STS single-region rule (user check before task 5), `detection/path.ts` renamed `path-result.ts` (an ESLint rule forbids a `path` import), a form-feed character that a PowerShell double-quoted string wrote into `remediation/types.ts` (found by ESLint, fixed), the label `none` renamed `partly visible` and `firstLoggedStep` added after the keys were confirmed.
- Visibility fixes reuse the remediation framework (patch ops, parameters, renderers, validation) as hardening: a generator is offered only when the evaluator says the step is recorded after the edit, so the engine never proposes a fix its own rules cannot prove.
- Tests: unit tests per log source, properties 17 to 22 (fast-check, 150 runs each, 40 for the fix property), fixture tests against the keys, the mapping table kept in sync with the steering file and with `docs/DETECTION_COVERAGE.md`.
## Daily log
### 2026-11-01
- Set up repo, steering docs, hooks, MCP config. Next: Spec 1 (security-graph).

### 2026-11-12
- Generated the `security-graph` spec with Kiro, reviewed requirements and design in two rounds (see the list above), then generated tasks.
- Implemented all 13 tasks: zod model, weight table, ResourceSource, GraphBuilder (strict and lenient), serialization, example graph, `scan()`. 132 tests pass, lint and secret-scan are clean.
- Next: Spec 2 (iac-parsers).
### 2026-11-14
- Finished the blast-radius spec (engine, analyst view, Playwright), kept the Possessed Lab key with declared required access, added managed policy attachments and the AWS managed policy table, changed the engine test hook to run related tests, and prepared the Vercel deployment (not deployed yet). Details in the sections above.

## Detection coverage workflow run
Record of the workflow that implemented the `detection-coverage` spec on branch `dev`, from start HEAD `04bf0c8` (2026-11-18) to `77121ea` (2026-11-19). Source: `.agents/tasks/detection-coverage/run-log.md` and `git log 04bf0c8..HEAD`.

### Shape and order
All steps ran one after another in a single checkout on `dev`. Nothing ran in parallel: parallel coders in one checkout would share one git index. The order was:
1. Tasks 1-4 (step rule, types, parser facts, verified mapping table). Commits `afc30f9`, `92184ba`. Hard stop 1.
2. Tasks 5-8 (evaluators, analysis, path result, `scan()` integration, answer keys). Commits `f6a2f5f`, `88bbe44`, `f89ce38`, `f578c88`. Checkpoint 7 passed without a stop. Hard stop 2.
3. Tasks 9-10 (property tests 17-22, visibility fixes, residual monitoring mitigation), with a review loop. Commits `644a862` (changes requested at stop 2) and `601e797`.
4. Tasks 11-12 (checkpoint 11, docs). Checkpoint 11 passed without a stop. Docs and the UI/maze/Playwright work were committed in `07c3f00`; the later step re-ran checkpoint 11 and the docs check in `0d85ee5`.
5. Task 13 (analyst view): implemented in `07c3f00`, re-verified in `02974b4`.
6. Task 14 (maze): implemented in `07c3f00`, re-verified in `04b33bb`.
7. Task 15 (Playwright): `e2e/detection.spec.ts` in `07c3f00`, re-run in `77121ea`.

Steps 4 to 7 found the work already done and committed by earlier steps, so they re-ran the checks and logged the results. They did not change code.

### Stops
- Hard stop 1, after task 4 (commit `afc30f9`): the final mapping table and the answers to the open questions. User answer: continue, keep the Bedrock agent row change, and accept the Manor as "visibility unknown".
- Hard stop 2, after task 8: the hand-derived `logged`, stealth and label values per house, and whether the Manor is silent end to end. User answer: keys confirmed; `assume` stays null for single-region trails; two changes: rename the label `none` to `partly visible`, and add `firstLoggedStep` to the engine path result (not to the keys). Done in `644a862`.
- Hard stop 3, task 16 (final report, commit `a9b4ff0`): npm test (engine 79 files / 1475 tests, web 22 files), test:engine, lint, Playwright 61 passed, property tests 3 separate runs pass; no house `main.tf` or `plan.json` changed; non-detection fields of all three keys identical to `04bf0c8`. Manor P1 `[false, null, false]`, stealth 0.67, "visibility unknown". User answer: before shipping, confirm the two stop-2 changes are in the final commit (both were: label `partly visible` in keys, schema, steering and UI, and `firstLoggedStep` with "First seen at step 5 of 5" for the Asylum in the analyst view, the maze HUD and Playwright), commit the review files, make `test:rules` say explicitly when it runs nothing, then push to `origin dev` without merging to main.
- After the answer: the two untracked review files (`review-engine.md`, `review-engine.json`) are part of the run record and were committed. `npm run test:rules` had no test files and passed silently; `packages/engine/scripts/test-rules.mjs` now prints "NO RULE TESTS FOUND ... Nothing was run" (and runs `vitest run test/rules` once rule tests exist), so the `test-rule-on-save` hook no longer hides that. `docs/HOOKS.md` notes it.
- Decisions recorded: Bedrock agent row changed to `false only` (data event, off by default); `assume` stays null for single-region trails, `escalate` is true for a single-region trail with global events on.

### Redone or changed
- Bedrock agent row (task 4.3): changed from `none` to `false only` after the AWS docs showed `InvokeAgent` is a data event for `AWS::Bedrock::AgentAlias`. Steering and `design.md` were updated first. Effect: Possessed Lab P6 step 2 went from null to false, stealth from 0.25 to 0.5.
- IAM/STS global service events (`f6a2f5f`, checked with the user before task 5): `escalate` is true for a single-region us-east-1 trail with global events on; `assume` stays null for single-region trails.
- `detection/path.ts` renamed to `path-result.ts`, because an ESLint rule forbids a `path` import.
- A form-feed control character, written into `remediation/types.ts` by a PowerShell double-quoted string, was found by ESLint and removed.
- The label rename and `firstLoggedStep` after stop 2 (above). A path whose steps are all logged keeps no label.
- `GHOST_UNLOGGED_ALPHA` renamed to `UNLOGGED_MARKER_ALPHA` in the steering file first, because the model uses no themed words.
- Property 21 (a visibility fix never lowers the number of logged edges) failed on a random seed (-1738925639) at the final run. Cause: for a trail with no selector, the first classic `event_selector` replaced the default management events with a read-only selector. Fix in `a22b7f9`: the data selector is written with `include_management_events = false`, the same edit adds a management selector when the trail had none, and the generator checks with the evaluator that management coverage is unchanged. Steering was updated and a regression test added. The property then passed 6 runs with random seeds.
- Two existing assertions were updated (one e2e, one unit) because the monitoring text is no longer "planned".
- `maze-ascii` files rewritten by a web test run were restored (`f578c88`).

### Review loop
The engine and remediation diff (`04bf0c8...HEAD`, engine, fixtures, steering) was reviewed once: verdict APPROVED, no findings (`.agents/tasks/detection-coverage/review-engine.md`). The reviewer read the recorded results and did not re-run the suites. Observations, not blockers and not changed: two comments in `validate.ts` contain a stray line break; the labels "visibility unknown" and "partly visible" go beyond the original request but were confirmed at stop 2. No `main.tf` or `plan.json` of any house was changed.

### Test results recorded
- Checkpoint 11 (`601e797`): engine 78 files / 1472 tests, lint clean.
- Tasks 12-15 (`07c3f00`): web 22 files / 309 tests, Playwright 61 tests (7 new).
- Final run (`a22b7f9`, re-run on `32bdc30`): engine 79 files / 1475 tests, web 22 files / 309 tests, root lint clean, Playwright 61 tests.

### AWS Documentation MCP verification
All mapping rows were verified on 2026-11-18 (task 4.3 and the follow-up the same day). Each row carries its date and URL in `.kiro/steering/detection-coverage.md` and in `detection/mappings.ts`.
- VPC flow logs: https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-basics.html (`runs-as` from EC2: flow-logs-limitations.html, no statement about IMDS, stays null).
- API Gateway access logging: set-up-access-logging.html.
- Lambda function URL: https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html and https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html. `InvokeFunctionUrl` is a data event, off by default; the second page lists only `Invoke`. The row proves `false` only.
- Bedrock agent: https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html. Row proves `false` only.
- S3 and DynamoDB data events, Secrets Manager, IAM and STS (`cloudtrail-integration.html`), GuardDuty IAM finding types (`guardduty_finding-types-iam.html`).
- Global service events: `cloudtrail-concepts.html` and `id_credentials_temp_region-endpoints.html` (follow-up check, 2026-11-18).
- Still null, no page settles them: `runs-as` from EC2, ECS and Lambda (the ECS page `task_iam_roles-logs.html` describes a container-instance audit log, not CloudTrail), RDS (the Aurora Data API page covers the Data API only), `pass-role`, and the Lambda function URL with a selector present.

## Lantern traps workflow run
Record of the workflow that implemented the required path of the `lantern-traps` spec on branch `dev`, from start HEAD `b98c258` (spec, design, tasks and the `decoys.md` steering) to the commit of task 14. Source: `.agents/tasks/lantern-traps/run-log.md` and `git log b98c258..HEAD`. The required path is the secret decoy end to end. Optional tasks 16 (decoy bucket with scoped selector and property 29), 17 (decoy access key) and 18 (CLI listing) were not run.

### Commits per task
One commit per top-level task, all on `dev`, nothing pushed.
- Task 1 steering follow-ups, schema and frozen keys: `f89574b`
- Task 2 lab answer key by hand: `ef08443`; follow-up `0488f56` (tighter frozen-key test)
- Task 3 parser and loader facts: `abdca53`
- Task 4 decoy node model: `f508b49`
- Task 5 metrics alert and `firstAlertedStep`: `e0e9e72`
- Task 6 decoy analysis in `scan()`: `bce4ca4`
- Task 7 decoy-secret generator and proof: `9c2fba5`
- Task 8 validation and residual mitigation: `f80bfdf`
- Task 9 fixture test against the engine: `0066fe5`
- Task 10 property tests 23 to 28: `7be8f76`
- Task 11 analyst view: `d8fc12c`
- Task 12 maze lantern: `d4a83ec`
- Task 13 Playwright: `6f99595`
- Task 14 documentation: the commit of this section
Run-log commits: `afddeaa`, `656b5da`, `2749c8e`, `79eea57`.

### Stops
- Hard stop 1, after task 2: the lab key values derived by hand (`.agents/tasks/lantern-traps/lab-derivation.md`). Holder: the ECS task role. Decoy route internet, lb, ecs, task role, decoy; `loggedRoute` `[false, false, null, true]`. P2 `firstLoggedStep` null to 4, `firstAlertedStep` null to 4; P3 `firstLoggedStep` 4 to 4, `firstAlertedStep` null to 4. No difference from the design. User answer: values approved, continue; first confirm the frozen-key tests still compare every pre-existing field and original note, ignoring only the new `decoySuggestions` and appended notes. Done in `0488f56` (14 mutations of a copy of the frozen key each fail the check).
- Question during task 10: what a second `proposeDecoys` returns for a step that already has a decoy (the design did not say). User answer: option (a), a `rejected` suggestion with reason `already-covered`, no ops, text "This route already has a decoy readable by <holder>, alarm wired at step N". Added to `decoys.md` and `remediation.md` first. The same answer approved the two engine bug fixes (below) and the reading of property 25.
- Hard stop 2, task 15 (final report): `.agents/tasks/lantern-traps/final-report.md`. Task 15 commit `1f1e4cd`.
- Hard stop 2 answer (user): accepted; push to `origin dev` (not main). Two requests: (1) the decoy docs state that the generated rule needs AWS provider >= 5.27.0 (`docs/LANTERN_TRAPS.md`); (2) the maze says which path the ghost replays when it is not the top path. Done: the replay notice now reads "Replaying P2: passes the task role." at the start and at every replay step (`replayWhy` in `apps/web/src/game/model/run.ts`, test in `decoys.test.ts`). Note: `layout.test.ts` "is quick" (150 ms budget) failed at 152-161 ms on this machine both with and without the change (timing, environmental); it passed in the full `npm test` earlier.

### Differences from the design
- `rejected` is a proposal status (with `reason`) of the remediation framework; a rejected proposal has no ops or text plan. New reason `already-covered` (decided with the user).
- `SourceError` gained severity `info` and a `code`; `BuildWarning.code` gained `DECOY_EDGE`, `DECOY_PIN`, `BLIND_DECOY`.
- `RawResource.providerVersion` feeds the `provider-too-old` rule. Account id comes from `mapOptions.accountId` or the 12-digit ids in ARN literals; several values give `needs-parameters`, never a default.
- `pathDetection` takes a third optional `DecoyAlarmMap`; `alert` and `firstAlerted*` are required result fields.
- `summarize` in `validate.ts` counts real edges only, so the holder to decoy edge is reported in the `decoy` block, not in `edges.added`.
- Maze: the model says decoy, not lantern (a theme test forbids the word there). A decoy node is not a room. The Possessed Lab top path P1 does not pass the task role, so `Maze.replay` is the first listed path through a holder room (P2 in the lab) and the notice says which. The maze after an approved decoy is the base maze plus the re-scan decoys.
- Analyst view: the approved decoy shows a row, not a before/after card; "Nobody is subscribed yet" comes from the empty `alertEmail` parameter.
- Consequential regeneration, not design changes: `apps/action/dist/index.js` (the repo guard compares it with the sources) and the 13 CLI golden JSON files (additive: `alert`, `firstAlertedStep`, `firstAlertedBasis`, `decoys: []`).

### Property-based testing
Property tests 23 to 28 (`decoys.properties.test.ts`, 100 runs each, three separate runs with different seeds) found three engine defects and one over-strict property:
1. The name-collision check skipped every tagged secret, so a tagged non-decoy secret could match the decoy ARN pattern and give the holder a real path. Fixed: the check uses every secret of the plan.
2. Stage 1 read the first holder-to-decoy edge, not the step (least-logged of parallel edges). An admin-equivalent holder under a ReadOnly trail was `ready` while stage 2 said not logged. Fixed in `decoys/proof.ts` with `stepLogged`.
3. Property 25 as written ("only added edges are holder to decoy") fails for an existing `*` on `*` identity, which also gets edges into the decoy. Accepted reading with stronger assertions: every added edge ends at a decoy, no edge leaves a decoy, no edge between real nodes is added or removed, and the real nodes reachable from the internet are unchanged.
4. A second `proposeDecoys` on the patched model gave a new ready decoy (see the question above).
The required WriteOnly test (`trap-rule.test.ts`): a trail with `read_write_type = "WriteOnly"` makes the secret decoy `rejected` with `unlogged-trap`; the same plan with `All` and `ReadOnly` is `ready` at step 4.

### Test results recorded
- Task 4: engine 90 files / 1598 tests, lint clean.
- Task 10: `npm test` all workspaces passed (engine 103 files / 1716 tests, theme 10, action 71, cli 165, web 305); property file three runs, seeds 1614818114, 871673117, 257691370, all passed.
- Task 12: web 25 files / 326 tests, theme 11 tests.
- Task 13: Playwright whole suite 63 passed; `e2e/lantern-traps.spec.ts` 2 tests. Every expected value is computed with the engine, none typed.
- Final numbers: see the final report.

### AWS Documentation MCP verification (2026-11-20, from `decoys.md` "Verified facts")
- CloudTrail events reach the default event bus only; a trail with logging enabled is required: https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail.html
- Rules in the default `ENABLED` state do not match read-only management events; `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS` is needed: https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail-management.html
- Terraform `aws_cloudwatch_event_rule.state` values (provider documentation, not an AWS page): https://raw.githubusercontent.com/hashicorp/terraform-provider-aws/main/website/docs/r/cloudwatch_event_rule.html.markdown
- S3 data events and bucket filter in EventBridge patterns: the first page above and https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-log-s3-data-events.html
- Secrets Manager events via CloudTrail (source `aws.secretsmanager`, best-effort delivery): https://docs.aws.amazon.com/eventbridge/latest/ref/events-ref-secretsmanager.html
- `AWS::S3::Object` data events (`GetObject`, `HeadObject`, `ListObjects`, `ListObjectVersions`): https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html
- Advanced selector scoping, advanced overwrites basic: https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html, https://docs.aws.amazon.com/awscloudtrail/latest/userguide/filtering-data-events.html, https://docs.aws.amazon.com/cli/latest/userguide/cli_cloudtrail_code_examples.html
- EventBridge `wildcard` operator: https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-create-pattern-operators.html
- `aws_secretsmanager_random_password` data source (provider documentation): https://raw.githubusercontent.com/hashicorp/terraform-provider-aws/main/website/docs/d/secretsmanager_random_password.html.markdown
- NOT verified: that a call made with a decoy user's key is recorded and how a row would be keyed (so the access key decoy stays rejected, `unverified-mapping`), and whether `ListObjectsV2` on a standard bucket is an `AWS::S3::Object` event (listing caveat of the optional bucket decoy).
## CLI and PR bot workflow run (`cli-and-pr-bot`)
Record of the workflow that implemented the `cli-and-pr-bot` spec on branch `dev`, from `ed96b97` (task 1) to the final checkpoint. Source: `git log` and `.kiro/specs/cli-and-pr-bot/`.

### Shape and order
The spec was written steering first (`.kiro/steering/cli-and-pr-bot.md`: exit codes, severity, `--fail-on`, `--min-risk`, the step rule for new and closed paths, SARIF shape, marker, size limits), then requirements, design and tasks, each approved before the next. Tasks ran one after another in one checkout, with a commit after each top-level task (`cli-and-pr-bot: task N ...`). Nothing ran in parallel.

### Stops
- After design: five answers on severity (`critical` when every step is certain, `high` when conditional, never a score threshold), moving the plan-to-scan pipeline into the engine (`loadPlanScan`), the step test for new and closed paths, the demo workflow layout and optional SARIF.
- After design again: `--min-risk` states what it hid; a shared `packages/theme` so the action and the web app share the themed words; the demo layout; `fail-on: new-path` for the demo.
- Task 3.8 (diff vs remediation agreement) was a conditional stop. It did not fire: the agreement test passed for all three houses.
- After task 9 (hard stop 2): the rendered PR comment and the SARIF summary of the demo diff were shown. Decisions: SARIF falls back to the resource block line with `--tf` (the action leaves out results with no location and says why), the duplicated fix comment line removed, "Fix this PR's change" before "Existing risk on this route", Terraform addresses instead of node ids, a "New crown jewels at risk" line. Done in `36f70e0`, with the steering, requirements, design and tasks updated in the same commit.
- Final report (task 13): the demo branch was not pushed and no pull request was opened.

### Changed or found on the way
- The report renderers, the diff and `loadPlanScan` live in the engine (the apps cannot import each other); only `packages/theme` knows Halloween words, and the wording test still keeps them out of the engine.
- `apps/action/dist` is committed. `apps/action/test/dist.test.ts` rebuilds it into a temp directory and fails when it differs, checks that the bundle holds no fixture text or secret-like value, and the secret scan covers it. `apps/action/test/secret-scan.test.ts` proves that: the scan's `--list` holds `apps/action/dist/index.js`, and a value planted in a temp copy of `dist` and `demo/` is flagged (the scan also no longer applies its 8 MB size cap to the dist). The same check runs in `.github/workflows/ci.yml`.
- `npm run lint` failed in `packages/engine/scripts/test-rules.mjs` (Node globals). Fixed in the ESLint config (`globals.node` for `scripts/`), not in the file (`9b1d966`).
- The early hand-made `demo/asylum-extra-door/` was removed from `dev`: a pull request needs those files to be new against its base. `scripts/demo-pr.mjs` creates them on the demo branch; tests and the golden case build the same files in memory. Terraform was not installed, so the branch plan comes from `--handwritten`.
- The demo workflow checks out the head in the workspace root (so paths in the comment and SARIF are repository paths) and the base in `base/`, and runs the action from the base checkout.

### Test results recorded
- Final run: `npm test` all workspaces (engine 87 files, action 8 files (71 tests), cli 10 files, web 22 files, theme 1 file), `npm run lint` clean, `npm run secret-scan` clean, Playwright 61 passed (before and after the final changes), the action dist rebuilt with no diff, goldens regenerated with no diff, no change under `fixtures/` or `packages/engine/test/snapshots`.
### Closing the run
- After the final report the user answered: fix the flaky layout test, record the run, push dev (not the demo branch). The demo branch and the pull request are made by the user.
- The one flake seen in the final run (pps/web/src/game/model/layout.test.ts, "dense graphs make routes cross", 5 s timeout hit under load, about 3 s alone) got an explicit 15 s timeout. The layout code and the assertions are unchanged.
- Review round after task 9: the rendered comment and SARIF summary were reviewed at the stop, changes made in 36f70e0 (see Stops).
- Handwritten-plan fallback: the demo walkthrough ran in a scratch clone with 
ode scripts/demo-pr.mjs --handwritten, because Terraform was not installed on the machine. The local plan.json is hand-patched (the demo README says so). The demo workflow generates real plans with Terraform in CI; check the Actions log of the demo PR for the setup-terraform and plan steps.

## game-feel run
### P0 keyboard (task 1)
- Reproduced with the Playwright MCP server using real clicks: after Restart and "Enter through" the active element is the page body and the movement keys go nowhere. Clicking the canvas does not focus the maze either.
- Why the old keyboard test passed: `e2e/maze.spec.ts` calls `.focus()` on `maze-canvas` before pressing keys, which puts focus exactly where the handler is. It never covers focus lost after a real click. `e2e/keyboard-real.spec.ts` clicks the controls a player clicks and never calls `.focus()`; its focus guards failed on the old code.
- Fix: one capture-phase `keydown` listener on the window (`ui/keys.ts`, `shouldHandleKey`), focus given to the maze when ready and after clicks on HUD or panel buttons (capture-phase click listener), and an inset focus ring on `:focus`.
- `HC_E2E_URL` lets Playwright run against a dev server started with `NEXT_PUBLIC_E2E=1`. Two specs that depend on dev-server timing fail there (for example the Asylum fix route click); the full suite passes with the normal two-build run.

### P1 to P3 and the final check
- Each stop was a real review: screenshots after P1, GIFs after P2, and the user's decisions (toast timing, the coach-mark arrow, keeping the sealed corridor visible through the fog) went into the steering file before the code.
- Tests caught two real problems on the way: the first vignette made corner labels fail WCAG AA (3.8:1), and the Playwright tip test showed that hoverable tip bubbles covered the next control.
- The two GIFs were recorded with the Playwright MCP server (frames from a real browser) and joined with `apps/web/scripts/frames-to-gif.mjs`.
