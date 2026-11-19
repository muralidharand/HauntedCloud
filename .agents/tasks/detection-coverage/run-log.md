# detection-coverage run log

Branch `dev`, start HEAD 04bf0c80f8714d5836d3266f109be40aa54e60a7. Worker session for tasks 1-4.

## Tasks 1-4
- Task 1: `stepLogged` in `analysis/collapse.ts` (least-logged edge), used by `attack-paths.ts`; test `test/analysis/step-logged.test.ts`.
- Task 2: `detection/facts-types.ts` (facts, zod only, so `graph/model.ts` can import it) and `detection/types.ts` (results); `NormalizedResource.detection`, `ScanOptions.detection`, `AnalysisResult.detection` (default empty; `scan()` returns it empty until task 6).
- Task 3: `parsers/aws/logging-facts.ts`, `statedRegionOf`, type-map entries (`aws_guardduty_detector`, `aws_flow_log`, `aws_bedrock_model_invocation_logging_configuration`, `aws_api_gateway_stage` satellite). Tests: `test/parsers/logging-facts.test.ts`, type-map test updated. 3.5: all parser, graph, attack-path and snapshot tests pass unchanged (houses give identical graphs).
- Task 4: `detection/mappings.ts` (`MAPPING_ROWS`, `ALERT_ROWS`, `guardProves`), `test/detection/mappings-sync.test.ts`.

## AWS Documentation MCP verification (task 4.3), 2026-11-18
- Lambda function URL with a selector: https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html (InvokeFunctionUrl is a data event, off by default) and https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html (the AWS::Lambda::Function table lists only Invoke). Still unsettled: `false only`.
- Bedrock agent: https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html says all Agents Runtime operations (InvokeAgent, InvokeInlineAgent) are data events, enabled with an advanced selector for `AWS::Bedrock::AgentAlias`. SETTLED for `false` (no selector means not recorded). Row changed from `none` to `false only`; steering table, design.md table (P6 step 2: null to false, stealth 0.25 to 0.5) updated first, then code. `DataSelector.type` gained `BedrockAgentAlias`.
- `runs-as` EC2: searched IMDS credential retrieval and CloudTrail: no page. Unchanged (`none`).
- `runs-as` ECS/Lambda: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_iam_roles-logs.html describes a container-instance audit log, not CloudTrail. No page for Lambda. Unchanged (`none`).
- RDS: https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/logging-using-cloudtrail-data-api.html is Data API only. Unchanged (`none`).

## Verification
- `npm run lint` (engine) clean; `vitest run` in packages/engine: 63 files, 1334 tests pass (before the final lint fix to one test file, re-run for that file: pass).

## Stops
- HARD STOP 1 reached after task 4 and the commit (see below).
## HARD STOP 1 report (commit afc30f9)
Final mapping table (all rows verified on 2026-11-18 with the AWS Documentation MCP server; same date as today):
- NETWORK-FLOW `network` into compute / load balancer / RDS: vpc-flow, proves true+false. flow-logs-basics.html
- APIGW-ACCESS `invoke` internet -> REST API: apigw-access, true+false. set-up-access-logging.html
- LAMBDA-URL-ENTRY `invoke` internet -> function URL: cloudtrail-data, false only. lambda urls-monitoring.html
- LAMBDA-INVOKE `invoke` identity/compute -> Lambda: cloudtrail-data, true+false. lambda logging-using-cloudtrail.html
- LAMBDA-URL-TO-FUNCTION: none (null). urls-monitoring.html
- S3-OBJECT `read`/`write` S3: cloudtrail-data, true+false. logging-data-events-with-cloudtrail.html, cloudtrail-logging-s3-info.html
- DYNAMODB-ITEM: cloudtrail-data, true+false. dynamodb logging-using-cloudtrail.html
- SECRET: cloudtrail-mgmt, true+false. secretsmanager monitoring-cloudtrail.html, logging-management-events-with-cloudtrail.html
- ASSUME, ESCALATE: cloudtrail-mgmt, true+false (true only with a multi-region trail). IAM cloudtrail-integration.html
- PASS-ROLE: none (null). cloudtrail-integration.html
- RDS-DATA: none (null). AuroraUserGuide logging-using-cloudtrail-data-api.html
- BEDROCK-AGENT `invoke`/`prompt` into a Bedrock agent: cloudtrail-data, false only (CHANGED in 4.3). bedrock logging-using-cloudtrail.html
- RUNS-AS-EC2: none (null). vpc flow-logs-limitations.html
- RUNS-AS-OTHER (ECS/Lambda): none (null), no page.
- CREDENTIAL: none (null), definition of the edge.
Alerts (GuardDuty, never set logged): runs-as EC2, runs-as ECS/Lambda, escalate; guardduty_finding-types-iam.html.

Open questions after 4.3:
- runs-as EC2: still null. No page says whether CloudTrail records IMDS credential retrieval.
- runs-as ECS/Lambda: still null. The ECS page found describes a container-instance audit log, not CloudTrail; nothing for Lambda.
- RDS: still null (Data API only).
- Bedrock agent: SETTLED for false. InvokeAgent is a data event (AWS::Bedrock::AgentAlias), not logged by default. No selector gives false; a selector gives null (the plan has no alias ARN). Effect: Possessed Lab P6 step 2 changes null to false, stealth 0.25 to 0.5, label unchanged (visibility unknown). Steering table and design.md table updated first.
- Lambda function URL with a selector: still null. The Lambda page lists only Invoke for AWS::Lambda::Function; the URL page says InvokeFunctionUrl is a data event.

## Follow-up after STOP 1 (user: CONTINUE, keep Bedrock agent change, Manor accepted as visibility unknown)
- Global service events check done 2026-11-18 (cloudtrail-concepts.html, id_credentials_temp_region-endpoints.html): escalate true for single-region us-east-1 trail with global events on; assume stays null for single-region (STS regional endpoint caveat). Commit f6a2f5f. Houses unchanged: Lab P1/P4/P5 assume steps null.
- Tasks 5, 6, 7: evaluators (cloudtrail, flow-log, api-gateway, alerts), analyze.ts, path-result.ts (renamed from path.ts: eslint rule forbids a "path" import), scan() integration. Tests: engine 73 files / 1418 tests pass, lint clean. Existing test updated: example-scan (scan graph equals built graph except logged).


## Task 8 (answer keys) - HARD STOP 2
- 8.1: haunted-houses.md ("Detection coverage per path") and expected.schema.json (logged, stealth, label required) updated BEFORE the keys. 8.3: frozen `test/fixtures/pre-detection-keys.json` created before editing the keys. 8.2: values derived by hand from main.tf + verified table (script `derive-keys` with literal values, not engine output). Engine run matched the hand-derived keys on the first run. 8.4: scripts/house-answers.ts and snapshots.ts carry logged/stealth/label (review aid).
- Engine: 74 files / 1431 tests pass; web 19 files / 282 tests pass; root npm run lint clean.
- Stopped at HARD STOP 2: waiting for the user to confirm the keys.


## After STOP 2 (user: keys confirmed; assume stays null for single-region; two changes)
- Label none renamed to "partly visible" (steering, schema, keys, engine). Decision: a path whose steps are all true keeps no label (nothing hidden). firstLoggedStep added to the engine path result (not to the keys; test derives it from each key logged list). Commit 644a862.
- Tasks 9-11: property tests 17-20, 22 (detection.properties.test.ts), 21 (visibility.properties.test.ts); visibility fixes (6 generators, selection visibility, validation detection + flag no-visibility-gain, residual monitoring mitigation, new parameter kind s3-bucket-name, text plans insert-block / insert-attribute (set-attribute insertIfMissing) / append-block blocks). Steering remediation.md updated first.
- Checkpoint 11 passed: engine 78 files / 1472 tests, lint clean. A control character (form feed) from a PowerShell double-quoted string in types.ts was found by eslint and fixed.


## Tasks 12-15 (docs, analyst view, maze, Playwright)
- Docs: docs/DETECTION_COVERAGE.md (kept in sync with MAPPING_ROWS by test/detection/docs-sync.test.ts), docs/KIRO_USAGE.md section with the workflow record.
- Analyst: wording.ts (text keyed by engine ids), real AttackPathsPanel (it was a placeholder) with stealth, label, first seen at step N of M and a state per step, Logged / Not logged / Unknown badge with sources or reason, separate May be alerted badge, dotted unlogged edge (UNLOGGED_EDGE_STYLE), legend row, Fix tab group "Make steps visible" (recommended and alternatives, validation with stealth before and after, approval through the existing flow, never in Fix all), BeforeAfterCard stealth rows.
- Maze: corridor.logged is the engine step value, invisible corridor drawing (INVISIBLE_CORRIDOR_ALPHA, dashed outline, tag "not logged"), marker alpha UNLOGGED_MARKER_ALPHA (renamed from GHOST_UNLOGGED_ALPHA in the steering file first: the model uses no themed words), HUD line "Top route: first seen at step N of M", test hook corridors[].logged and ghost().alpha, theme.ts row.
- Tests: web vitest 22 files / 309 tests pass; Playwright 61 tests pass (7 new in e2e/detection.spec.ts); one existing e2e and unit assertion updated (monitoring text no longer "planned").


## Task 16 final checkpoint
- Property 21 found a real bug at the final run (random seed -1738925639): the first classic event_selector of a trail with no selector replaced the default management events with a read-only selector, so a visibility fix lowered the number of true edges. Fixed: a data selector is written with include_management_events = false, the same edit adds a management selector when the trail had no classic selector, and the generator checks with the evaluator that the management coverage is unchanged. Steering updated, regression test added, property runs 6 times with random seeds: pass.
- Final: npm test (engine 79 files / 1475 tests, web 22 files / 309 tests), root lint clean, Playwright 61 tests pass. No change to any house main.tf or plan.json; changes outside the spec areas: none.

## Re-run of checkpoint 11 and docs check (task 11-12 step)
- Tasks 11 and 12 were already done in earlier commits (checkpoint 11, docs/DETECTION_COVERAGE.md, KIRO_USAGE.md verification lines). Re-run on 32bdc30: test:engine 79 files / 1475 tests pass, test:rules (no files under test/rules, exit 0), lint clean for engine and web. Final per-path values of logged, stealth and label are the keys confirmed at STOP 2; no engine/key difference.

- Task 13 (analyst view) already implemented in 07c3f00; re-verified: npm test (web 309 passed) and npm run lint clean.
## Task 14 (maze) re-verified
- Already implemented in 07c3f00 and ticked. npm test: engine 79 files / 1475 tests, web 22 files / 309 tests pass; npm run lint exit 0. maze-ascii files restored after the web run.

## Task 15 re-verified
- e2e/detection.spec.ts (7 tests) already in 07c3f00; Playwright re-run: 61 passed. No difference from the Manor expectations (Not logged, Visibility unknown).

## HARD STOP 3 answer and ship
- Report sent at a9b4ff0. User: confirm the two stop-2 changes (label partly visible; firstLoggedStep, first seen at step 5 of 5 for the Asylum). Both already in a9b4ff0: keys, schema, steering, labels.ts, wording.ts, AttackPathsPanel (path-first-seen), maze HUD (hud-first-seen), e2e/detection.spec.ts asylum test, engine path-result.ts.
- Ship: review-engine.md/json committed as run record; test:rules now prints NO RULE TESTS FOUND (scripts/test-rules.mjs); docs/KIRO_USAGE.md and HOOKS.md updated; pushed to origin dev, not merged to main.

