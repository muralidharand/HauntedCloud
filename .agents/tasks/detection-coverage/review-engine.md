# Review: detection-coverage, engine and remediation

Verdict: APPROVED. No blockers.

Scope: diff 04bf0c8...HEAD for packages/engine, fixtures, .kiro/steering. I read the recorded results in the commit messages and did not re-run the suites. The latest commit records engine 79 files / 1475 tests, web 22 files / 309 tests, lint clean and Playwright 61 tests passing.

## Checks against the spec

- **false vs null.** In `cloudtrail.ts`, `flow-log.ts` and `api-gateway.ts`, `false` is returned only for a verified absence: no trail, a disabled trail, management events excluded, no selector of that type, a scope mismatch, or no flow log in the plan. `null` is returned for Unknown config, an unstated region, an unevaluable selector, an organization trail, and any row that is not verified. `analyze.ts` returns `null` for unverified rows and applies the `proves` guard (`guardProves`), so a row that proves `false` only never yields `true`. The Lambda function URL and Bedrock agent rows use `cloudtrailDataAbsence`: `false` when no selector of the type exists, otherwise `null`.
- **Collapsed step takes the least-logged value.** `stepLogged` in `collapse.ts` returns false if any edge is false, else null if any is null, else true. `attack-paths.ts`, `path-result.ts` and `residual.ts` all use it. `test/analysis/step-logged.test.ts` covers read unlogged plus write logged giving false, and all permutations. Property 22 covers it as well.
- **GuardDuty never sets `logged`.** `alerts.ts` only produces the `alerts` list from verified rows, and only when a detector has `enable` true. `evaluate()` never reads detectors. Alerts do not enter stealth, label or `firstLoggedStep`.
- **No change to edges or paths.** `scan.ts` runs `analyzeDetection` on a copy that differs from the built graph only in `logged`. The only `logged` reads outside `detection/` are display or copy sites (`edgeDetail`, serialize, builder sort). Nothing in scoring, ranking, choke points or min-cut reads it. Property 18 checks this.
- **Visibility fixes are hardening.** `Selection` has a separate `visibility` kind, and `proposeFixes` rejects it, so it never enters a choke or fix-set plan. The `no-visibility-gain` flag is raised unless the stealth of the targeted path drops. The management-event narrowing bug (property 21) is fixed in `a22b7f9`.
- **Residual monitoring.** `monitoringFor` replaces the "planned" placeholder: recorded gives `available: false`, silent gives the visibility fix text with `available: true`, and unknown gives the reason with `available: false`. `decoy` stays "planned", as specified.
- **Fixtures.** No `main.tf` appears in the diff stat. The `expected.json` diffs for manor, asylum and possessed-lab add only `logged`, `stealth` and `label`. The schema change is additive. `pre-detection-keys.json` freezes the old keys and a test compares them. The manor key is `[false, null, false]`, stealth 0.67, "visibility unknown": the final S3 read is unlogged and the manor is not silent end to end, as reported at hard stop 2. The keys are derived from the verified table, not from tuned rules.
- **Engine hygiene.** There are no Halloween names in `packages/engine/src` (only the package name and comments that cite steering file names). There are no Node-only APIs (`fs`, `path`, `process`, `node:`). Each new module has a test: cloudtrail-mgmt, cloudtrail-data, vpc-flow, apigw-access, bedrock-invocation, alerts, analyze, path, false-vs-null, houses-detection, mappings-sync, docs-sync, performance, properties 17-22, parser facts, visibility generators.
- **Mapping verification.** Every row in `.kiro/steering/detection-coverage.md` has a date (2026-11-18) and a URL. Rows without verified docs (pass-role, RDS data, runs-as, credential) give `null`. A sync test ties the table to `mappings.ts`.

## Observations (not blockers)

- Two comments in `validate.ts` contain a stray line break inside a block comment, which renders as "odes.join('>')". Lint passes and behavior is unaffected.
- The labels "visibility unknown" and "partly visible" go beyond the original request. They are defined in steering and the answer keys, which the user confirmed at hard stop 2, so I did not block on them.
