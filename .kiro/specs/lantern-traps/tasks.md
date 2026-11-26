# Implementation Plan
Order: steering and schema first, then the lab key BY HAND (before any engine code, so no value can be shaped by engine output), then facts and the node model, metrics, the decoy analysis, the required generator and its proof, validation and mitigation, properties, analyst view, maze, Playwright, docs, final checks. The required path is the SECRET decoy end to end. Tasks marked `(*)` are optional (the bucket decoy with its scoped selector and property 29, the access key decoy, the CLI listing): they are NOT part of the required run and are done only when the user asks.

Rules for every task:
- Steering (`decoys.md`, `detection-coverage.md`, `remediation.md`, `graph-model.md`, `iac-parsing.md`, `haunted-houses.md`) was updated with the requirements and design. Change a shared value in steering FIRST, then code. `game-design.md` and `expected.schema.json` change in task 1, before their consumers.
- The answer key is the contract: a mismatch between the engine and the key is reported to the user, never fixed by editing the key or by shaping a rule (`no-rules-tuned-to-answer-keys`). No house `main.tf` or `plan.json` changes. No attack path, entry point, crown jewel, choke point, minimal fix set, `fixCost`, `totalWeight`, `logged`, `stealth` or `label` of any key changes.
- Engine tests: `npm run test:engine`; web: `npm test`; finish with `npm run lint`. Run lint and tests as separate single calls. Run property tests several times. Edit source with the edit tools (not scripted PowerShell string replaces; code with `${...}` and CRLF files in `apps/web/src` break them).
- Engine code uses "decoy", "honeytoken", "holder", `detectedAtStep`, `firstAlertedStep`. "Jack-o'-lantern" and "lantern" appear only in `packages/theme/src/theme.ts`, UI labels read from it, and docs.
- Commit after each top-level task (message `feat(lantern-traps): task <n> <title>`), staging only the files of that task by name. Do not stage the unrelated modified files under `.agents/tasks/maze-ascii/` or `.playwright-mcp/`. Never push. Append one entry per task to `.agents/tasks/lantern-traps/run-log.md` (task, commit, test result, any difference from the design).
- Hard stops are marked STOP: pause the run, show the user the requested material, wait for the answer, record the answer in the run log.

- [x] 1. Steering follow-ups, schema and frozen keys
  - [x] 1.1 `fixtures/haunted-houses/expected.schema.json`: add the OPTIONAL top-level `decoySuggestions` array and its definition exactly as described in `haunted-houses.md` ("Decoy suggestions per house") and the design (fields `step`, `kind`, `holder`, `name`, `decoyNode`, `status` enum `ready`, `paths[]` with `id`, `decoyRoute`, `loggedRoute`, `before`, `after` as `{ firstLoggedStep, firstAlertedStep }` each integer >= 1 or null). `additionalProperties: false`. The three existing keys must still validate.
    - _Requirements: 9.1_
  - [x] 1.2 `.kiro/steering/game-design.md`: add the `node-decoy` token (shape plus text label "decoy", colour contrast row) and the "Maze game values" rows for the lantern (`LANTERN_BEAT_MS`, lit and unlit sprite names, glow values, HUD strings `Attacker detected at step N`, `Alarm at step N`, `Waiting`, `No log can see this lantern`), and the theme row "jack-o'-lantern = decoy". Values only; no code.
    - _Requirements: 10.3, 11.3_
  - [x] 1.3 Frozen snapshot of the three keys BEFORE any key edit: `packages/engine/test/fixtures/pre-lantern-keys.json` (same pattern as `pre-detection-keys.json`), plus a test that fails when any non-`decoySuggestions` field of any key differs.
    - _Requirements: 9.4_
  - [x] 1.4 Run the schema validation test and the fixture consistency test; commit.

- [x] 2. Lab answer key BY HAND (no engine code yet)
  - [x] 2.1 Read `fixtures/haunted-houses/possessed-lab/main.tf` (trail, provider region, secrets, task role, ECS, load balancer) and the verified table in `detection-coverage.md`. Derive, without running any new code, for the residual step `entry:aws_lb.web|compute:aws_ecs_service.legacy`: the top path, the holder (earliest identity at or after the step's `from` index), the decoy route for EVERY listed path that contains the holder, the route's per-step `logged`, and `firstLoggedStep` and `firstAlertedStep` before and after for each of those paths, plus the suggested name (common slash-prefix of the plan's secret names + `db-admin-backup`) and decoy node id (`decoy_<kind>_<holder label>`). Expected by the design: holder `identity:aws_iam_role.task`; route `internet, entry:aws_lb.web, compute:aws_ecs_service.legacy, identity:aws_iam_role.task, secret:aws_secretsmanager_secret.decoy_secret_task`; `loggedRoute` `[false, false, null, true]`; P2 logged null to 4 and alerted null to 4; P3 logged 4 to 4 and alerted null to 4; name `lab/prod/db-admin-backup`. Report every difference from these expected values.
    - _Requirements: 9.2, 5.3, 6.3_
  - [x] 2.2 Write the derivation (steps and reasons, including why no identity exists earlier on the route and why the secret read is `true` through the single-region trail in the provider region) to `.agents/tasks/lantern-traps/lab-derivation.md`, and write `decoySuggestions` into `fixtures/haunted-houses/possessed-lab/expected.json` (2-space indent, key order, trailing newline) with a `notes` entry explaining that P3 gets the alarm and not an earlier sighting. Manor and Asylum keys unchanged. Update `fixtures/haunted-houses/possessed-lab/README.md` only if it states counts that change (it should not).
    - _Requirements: 9.2_
  - [x] 2.3 Fixture consistency test (no engine): route shape (first `internet`, last the decoy, the node before it the holder), `loggedRoute.length == decoyRoute.length - 1`, last `loggedRoute` value `true`, `after.firstLoggedStep` equals the smaller non-null of `before` and the first `true` index, `after.firstAlertedStep` equals the last route index, `before` equals the values read from the named path's `logged` list in the same key (`firstAlertedStep` before `null`), path ids exist; and the frozen-snapshot test of 1.3 still passes.
    - _Requirements: 9.6_
  - [x] 2.4 Commit.
  - [x] 2.5 STOP 1. Show the user, per listed path through the holder, the before and after `firstLoggedStep` and `firstAlertedStep`, the route and `loggedRoute`, the name and decoy node id, and every difference from the design. Wait for the answer; apply any correction to the key and to steering first, then continue.

- [x] 3. Parser and loader facts
  - [x] 3.1 `parsers/terraform-plan.ts` and the redaction helper: the sentinel becomes `{ redacted: true, ref?: string }`, `ref` taken from the `configuration` expression references of the redacted attribute (the address only, never a value); the quiet data type `aws_secretsmanager_random_password` is ignored with NO warning. Update `iac-parsing.md` tests; the committed `plan.json` files produce identical output except that a redacted attribute with a reference now carries `ref` (list any such change in the run log and check the parser snapshot).
    - _Requirements: 1.5_
  - [x] 3.2 `parsers/aws/decoy-facts.ts`: value origin of an `aws_secretsmanager_secret_version` (`generated` when the `ref` starts with `data.aws_secretsmanager_random_password.`, else `literal-or-other`), and the helpers the shape check needs.
    - _Requirements: 1.1_
  - [x] 3.3 `parsers/aws/type-map.ts` and `logging-facts.ts`: read `aws_cloudwatch_event_rule`, `aws_cloudwatch_event_target`, `aws_sns_topic`, `aws_sns_topic_policy`, `aws_sns_topic_subscription` as `logging` nodes (subtype `alert-route`, no edges) with the `AlertRouteFacts` of the design (target and subscription folded onto their rule or topic; Unknown values as `'unknown'`; an unparseable resource gives one warning). Add the facts union member to `detection/types.ts`.
    - _Requirements: 3.7_
  - [x] 3.4 Tests under `packages/engine/test/parsers/`: sentinel `ref` (reference, none, constant), quiet data type (no warning, no node), each alert route type with defaults and Unknown values, folding, warning on an unparseable resource, no new edges or findings. Hand-written plan JSON under `packages/engine/test/fixtures/decoys/` with a README stating why (the data source calls the AWS API at plan time, so a plan with the decoy cannot be generated offline).
    - _Requirements: 1.5, 3.7, 14.2_
  - [x] 3.5 Run the parser, graph, attack-path, detection and fixture snapshot tests: the three houses must give identical graphs, paths, choke points, fix sets and warnings. Record the result; commit.

- [x] 4. Decoy node model
  - [x] 4.1 `graph/model.ts`: optional `decoy: true` on the node and `NormalizedResource.decoy` (zod schemas, serializer, strict and lenient builder rules: a decoy with an outgoing edge is a build error in strict mode and a skipped edge with a warning in lenient mode).
    - _Requirements: 1.4, 1.6_
  - [x] 4.2 `decoys/recognise.ts` and the mapper: tag AND shape for a secret (generated value by reference; the bucket shape rule is added with the optional bucket decoy), `decoy: true`, `sensitivity` 0 (the mapper skips `defaultSensitivity`), info diagnostic `decoy-recognised`, warning `decoy-shape-mismatch` for a tagged resource that fails the shape (kept as a normal resource), `crownJewelPins` entry for a decoy ignored with a warning.
    - _Requirements: 1.1 to 1.3_
  - [x] 4.3 Analyses: `listCrownJewels`, `listEntryPoints`, reachability counters, `exposedSensitivity` and blast radius skip decoys; blast radius gains the optional `decoyCount`; every existing field keeps its value.
    - _Requirements: 1.4_
  - [x] 4.4 Tests `test/decoys/recognise.test.ts` and graph tests: tag plus shape, tag without shape (normal node plus warning), sensitivity exemption for a secret named `prod/db-admin-backup`, pin ignored, builder rules, analyses skip the decoy, `decoyCount`, a scan with and without a decoy equal on every old field. Run the three-house snapshots (unchanged); commit.
    - _Requirements: 1, 14.2_

- [x] 5. Metrics: `alert` and `firstAlertedStep`
  - [x] 5.1 `detection/types.ts` and `detection/path.ts`: per step `alert` (`{ basis: 'alarm' }`, `{ basis: 'may-alert', families }`, `null`), per path `firstAlertedStep` and `firstAlertedBasis`; `alarm` only for a decoy target with `alertWired === true` and a `logged === true` step (the decoy map is an input, empty when there are no decoys), `may-alert` from the step's GuardDuty `alerts`, `alarm` wins at the same step. Export schemas and types.
    - _Requirements: 6.1, 6.5_
  - [x] 5.2 Update `detection-coverage.md` tests (path result); add `test/detection/first-alerted.test.ts`: no decoy and no detector gives `null`; GuardDuty row gives `may-alert`; alarm needs logged and wired; bounds; independence from `stealth`, label and `firstLoggedStep`; a scan with and without the new fields equal on every old field. Run the detection and attack path tests (unchanged results); commit.
    - _Requirements: 6.1, 6.2, 14.2_

- [x] 6. Decoy analysis in `scan()`
  - [x] 6.1 `decoys/alert-route.ts`: `alertWired(decoy, facts, loggedTouch)` exactly as in the design (rule state for the secret kind, `source` `aws.secretsmanager`, `detail-type`, `eventSource`, event names including `GetSecretValue`, the `secretId` wildcard filter, the default bus, a target to a topic of the plan, a topic policy for the events service from the rule's literal ARN; `true`, `false` or `null`). Pattern parsing lives in one module.
    - _Requirements: 3.7, 3.8_
  - [x] 6.2 `decoys/holder.ts`: top path, holder (earliest identity at index >= the step's `from` index, else `no-holder`), decoy routes for every listed path that contains the holder. `decoys/analyze.ts`: `scan().decoys` (`node`, `kind`, `holder`, `route`, `logged[]`, `detectedAtStep`, `alertWired`, `firstAlertedStep`) and the warning `blind-decoy`; `scan()` runs it after detection and feeds `alertWired` to the path metrics of task 5. `metrics.ts`: `report(path, route)` with `before`, `after` (smaller non-null) and `gain`.
    - _Requirements: 1.7, 5.2, 5.3, 6.1_
  - [x] 6.3 Tests `test/decoys/holder.test.ts`, `alert-route.test.ts`, `analyze.test.ts`, `metrics.test.ts` on hand-written inputs: earliest holder, `no-holder`, admin-equivalent holder, several paths through one holder, wired, unwired, wrong state, wrong event name, wrong topic, Unknown pattern, `gain` values. Commit.
    - _Requirements: 14.2_

- [x] 7. The `decoy-secret` generator and its proof
  - [x] 7.1 Framework: `category: 'fix' | 'hardening' | 'decoy'` on the generator contract (every existing generator declared, no behaviour change); parameter kinds `secret-name`, `email`, `account-id`, `region` with one validator each in `parameters.ts` and their tests; `decoy` selection type; `rejected` proposal status and the reason codes of the design. Update `remediation.md` tests that enumerate generators or parameter kinds.
    - _Requirements: 2.1, 2.6_
  - [x] 7.2 `decoys/names.ts`: name suggestion (common slash-prefix of the plan's secret names + `db-admin-backup`, else `prod/db-admin-backup`), `name-collision` (equal, prefix, or `<name>-` prefix of an existing secret name), account id and region from the plan (single value, else `needs-parameters`).
    - _Requirements: 2.6_
  - [x] 7.3 `remediation/fixes/decoy/decoy-secret.ts`: the data source (text plan only; the patched model carries the sentinel `{ redacted: true, ref: 'data.aws_secretsmanager_random_password.<label>' }`), `aws_secretsmanager_secret` and `aws_secretsmanager_secret_version` with the decoy tag, the holder policy `decoy-secret-<holder label>` (LITERAL ARN `arn:aws:secretsmanager:<region>:<account>:secret:<name>-*`, `role` reference to the holder; omitted with `already-readable` when the holder already has an unconditional allow), and the alert route builder `decoys/alert-route.ts` (`aws_sns_topic`, `aws_sns_topic_policy` with literal ARNs, `aws_cloudwatch_event_rule` with state `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`, `aws_cloudwatch_event_target`, optional `aws_sns_topic_subscription` for `alertEmail`). No trail is ever edited. With no trail in the plan: a minimal trail (management events, single region, `include_global_service_events = false`) with the required parameter `s3_bucket_name` (`needs-parameters`). Reject with `provider-too-old` when a stated provider constraint allows a version before 5.27.0.
    - _Requirements: 2.1, 2.2, 2.5, 2.7 to 2.9, 3.0, 3.4, 3.5_
  - [x] 7.4 `decoys/proof.ts` stage 1 (apply ops, `mapAndLink`, `buildGraph`, `analyzeDetection`, read the touch step and `alertWired`) and `decoys/propose.ts` (`proposeDecoys(ctx, selection, values?)`, status order of the design, report per Requirement 5.3). A rejected proposal carries the reason text ("a trap no log can see is no trap" plus the missing source) and no downloadable patch.
    - _Requirements: 4.1 to 4.4, 5.1 to 5.6_
  - [x] 7.5 REQUIRED tests `test/decoys/decoy-secret.test.ts` and `trap-rule.test.ts`: the ready proposal (exact ops, labels, tags, no literal secret, literal ARNs), parameters and suggestions (the lab name `lab/prod/db-admin-backup`), `name-collision`, `needs-parameters` for account and region and for the log bucket, diff and snippet output, determinism, no input mutation; the trap rule per trail state: no trail (minimal trail, `needs-parameters`), multi-region and single-region in the same region (ready), disabled, organization, single-region in another region, management events excluded (all `rejected`, `unlogged-trap`); and the WriteOnly case: a trail with `event_selector` `read_write_type = "WriteOnly"` and management events included makes the proposal `rejected` with `unlogged-trap`, no trail edit is proposed, and the same plan with `All` (and with `ReadOnly`) is `ready`. A secret-scan test over every generated patch.
    - _Requirements: 14.0, 14.1, 14.2, 2.8_
  - [x] 7.6 Commit.

- [x] 8. Validation, fix-all and the residual mitigation
  - [x] 8.1 `remediation/validate.ts`: validation for a `decoy` plan with the real-metrics filter, the `decoy` block, flags `unlogged-trap`, `decoy-unwired`, `decoy-changes-real` (not overridable), warning `no-subscriber`, and the `adds-edge` warning suppressed for the decoy edge. Digest, approval and stale rules unchanged. Decoy plans are never part of a fix set or Fix all.
    - _Requirements: 7.1 to 7.3, 2.9_
  - [x] 8.2 `remediation/residual.ts`: replace the "planned: decoy traps" line with `decoyMitigationFor` (best accepted suggestion by lowest `detectedAtStep`, then kind order; rejection reason as text with `available: false`); update the existing tests and snapshots that contain the placeholder, and nothing else.
    - _Requirements: 8.1 to 8.3_
  - [x] 8.3 Tests: validation of the lab suggestion (ok, no flags, real metrics unchanged, `adds-edge` suppressed), a tampered patch flagged `decoy-changes-real`, stage 1 and stage 2 agreement (status, route `logged`, `detectedAtStep`, `alertWired`, both metrics) on hand-written plans, approval and stale checks, fix-all result unchanged for the three houses, mitigation text. Run the remediation tests; commit.
    - _Requirements: 7, 8, 14.2_

- [x] 9. Fixture test against the engine
  - [x] 9.1 `test/fixtures/lab-decoy.test.ts`: scan the lab, run fix-all, take its residual step, call `proposeDecoys`, and compare with the key field by field (printing house, step and field on a mismatch); assert the Manor and the Asylum fix-all leave no residual step and list no suggestion; assert the three-house graphs, paths, choke points and fix sets are unchanged (frozen snapshot of 1.3). A mismatch is reported to the user and discussed, never fixed by editing the key or a rule.
    - _Requirements: 9.3 to 9.5_
  - [x] 9.2 Commit.

- [x] 10. Property tests (required: 23 to 28)
  - [x] 10.1 Extend the plan generators (`test/properties/plan-generators.ts`): decoy-secret additions on generated plans, trails (multi-region and not, disabled, organization, `ReadOnly`, `WriteOnly`, `All`, advanced and classic selectors, none), holders (ordinary and admin-equivalent), colliding and prefix-colliding names, several secrets with and without a common prefix, tagged non-decoy shapes, alert route resources complete, partial and Unknown.
    - _Requirements: 7.5_
  - [x] 10.2 `test/properties/decoys.properties.test.ts` (at least 100 runs, printed seed, each test naming its number): 23 real reachability and metrics unchanged; 24 attack paths, choke points and fix set deep-equal; 25 no real edge added, removed or changed, only `holder -> decoy` added, no `logged` lowered; 26 accepted proposals have the touch step `true`, matching `detectedAtStep`, `alertWired` true and `firstAlertedStep` equal to it, an unlogged trap is always rejected (including every `WriteOnly` trail); 27 never a crown jewel, tag on a non-decoy shape never exempts, deterministic and pure, a second pass gives no suggestion for a covered step; 28 `firstAlertedStep` bounds, basis and independence. Run three separate times; commit.
    - _Requirements: 7.4, 7.6_

- [x] 11. Analyst view
  - [x] 11.1 `apps/web/src/analyst/`: `DecoyPanel` (group "Decoys" in the Fix tab and from a residual step card): kind, holder, name, per path `First seen at step N of M` and `Alarm at step N of M` before and after with `gain` words, `Alarm wired` or `Nobody is subscribed yet`, caveats, the diff or snippet, parameter inputs with editable suggestions (shared `ParameterInput`), Check, Approve, download through the shared plan actions; a rejected suggestion shows no actions and its reason. Never inside "Fix all". Nothing computed in the UI.
    - _Requirements: 10.1, 10.2, 10.6_
  - [x] 11.2 `AttackPathsPanel` and `EdgeDetails`: "alarm at step N" or "may alert at step N" next to "first seen at step N of M"; `null` reads "not seen in the logs we can confirm" and "no alarm". Decoys panel row for approved decoys (`detectedAtStep`, `firstAlertedStep`); Cytoscape decoy node shape with the text label "decoy" through the `node-decoy` token (consumed through `tokens.ts`, contrast test extended).
    - _Requirements: 10.3, 10.4_
  - [x] 11.3 Tests: component tests for the panel states (ready, needs-parameters, rejected, approved), the wording test (no mapping from edge kind to log source, no decoy name list, no Halloween word in analyst identifiers), the tokens contrast test. Run `npm test` (web) and lint; commit.
    - _Requirements: 10.5, 14.3_

- [x] 12. Maze lantern
  - [x] 12.1 `apps/web/src/game/model/constants.ts` (values from task 1.2 only), `packages/theme/src/theme.ts` row "jack-o'-lantern = decoy" (re-exported by `apps/web/src/game/theme.ts`), and the Model: `lanterns` from `scan().decoys` of the same patched scan the fixes use (state `waiting`, `lit`, `blind`). The lantern is a prop in the holder's room: layout, par, score, reveal, fog and blast radius behaviour untouched.
    - _Requirements: 11.1, 11.3_
  - [x] 12.2 Render and replay: the lantern sprite in the holder's room, one replay beat of `LANTERN_BEAT_MS` when the ghost reaches the holder's room, lit state, HUD strings, `No log can see this lantern` for a blind decoy, screen reader text, reduced motion (text and sprite swap, no glow animation); `window.__hcMaze` (e2e build only) gains `lanterns()`.
    - _Requirements: 11.2, 11.4_
  - [x] 12.3 Tests: game model unit tests (lanterns only from engine decoys, no change to score, par, reveal), theme test (mapping, no Halloween word in engine code). Run the web tests and lint; commit.
    - _Requirements: 11.5_

- [x] 13. Playwright
  - [x] 13.1 `apps/web/e2e/lantern-traps.spec.ts`: load the Possessed Lab, open the residual lb to ecs step, check holder (the ECS task role), `First seen at step 4`, `Alarm at step 4` after and the before texts (values computed through the engine, never typed); Check and Approve through the existing flow; attack paths and fix set unchanged; decoys panel lists the approved decoy; open the maze, "Watch the ghost", check through `window.__hcMaze` that the lantern is lit when the ghost reaches the task role's room and the HUD shows `Attacker detected at step 4` and `Alarm at step 4`. No network. Revert `apps/web/tsconfig.json` entries added by the e2e build. Run the whole Playwright suite; commit.
    - _Requirements: 13.1 to 13.4_

- [x] 14. Documentation
  - [x] 14.1 `docs/LANTERN_TRAPS.md`: the decoy secret, the trap rule, the alert wiring, the two metrics, placement, the lab example with before and after, what a decoy does not do (does not stop anything, delivery is best effort, state holds the generated value, the tool never uses it), the optional kinds as not built. `docs/SPEC_PROMPTS.md`: the spec prompt. `docs/REMEDIATION.md` and `docs/DETECTION_COVERAGE.md`: one short pointer each.
    - _Requirements: 15.2, 15.3_
  - [x] 14.2 `docs/KIRO_USAGE.md`: a "Lantern traps workflow run" section (start HEAD, commits per task, hard stops and the user's answers, test results, differences from the design) and the AWS Documentation MCP verification list (dates and URLs from `decoys.md`, "Verified facts", including what was NOT verified); source: `.agents/tasks/lantern-traps/run-log.md` and `git log`. Commit.
    - _Requirements: 15.2_

- [x] 15. Final checks and report
  - [x] 15.1 `npm test`, `npm run test:engine`, `npm run lint`, Playwright, property tests three separate runs, the 500-resource performance test (scan inside the budget with and without decoys; stage 1 suggestions for five residual steps inside the budget together with the scan), the secret-scan test, the wording tests. Check that no house `main.tf` or `plan.json` changed, that the non-`decoySuggestions` fields of all three keys are identical to the start HEAD, and that Manor and Asylum list no suggestion.
    - _Requirements: all_
  - [x] 15.2 Write `.agents/tasks/lantern-traps/final-report.md` (what was built, test results, every difference from the design, the optional tasks not done, risks: empty-bucket caveats are for the optional kind, best-effort delivery, state holds the generated value, provider version rule, ListObjectsV2 unverified, access key unverified).
  - [x] 15.3 STOP 2 (final report). Show the report to the user. Do NOT push. Wait for the user's answer and record it in the run log.

- [ ]* 16. Optional: decoy bucket (scoped selector, property 29) _Deferred: the secret decoy proves the whole loop; the bucket needs a scoped event selector and a decision on empty-bucket caveats._
  - [ ]* 16.1 Extend `recognise.ts` with the bucket shape (no `aws_s3_object`, `aws_s3_bucket_policy`, `aws_s3_bucket_acl`, `aws_s3_bucket_notification`, replication resource).
  - [ ]* 16.2 `decoys/decoy-selector.ts` and `remediation/fixes/decoy/decoy-bucket.ts`: the Scoped Selector (advanced: `eventCategory` Data, `resources.type` `AWS::S3::Object`, `resources.ARN` equals the bucket ARN and starts with it plus `/`, `readOnly` true), the trail-state table of `decoys.md` (advanced append; no selector adds an advanced management selector plus the decoy one; classic appends one scoped classic selector; disabled, region mismatch, organization rejected; no trail a minimal single-region trail with the decoy selector only and the log bucket as a required parameter), reusing `existingTrails`, `editable`, `hasClassicSelectors`, `keepsManagement`, `patchedTrail`, `addListItems` from `visibility/trails.ts`. The detection facts reader accepts `equals` and `starts_with` together on one `resources.ARN` field (test first). Bucket rule: state `ENABLED`, source `aws.s3`, event names `GetObject`, `HeadObject`, `ListObjects`, `ListObjectsV2`, `bucketName` filter. Parameters `namePrefix` (placeholder `<NAME_PREFIX>`), same alert route builder. Card caveats: the proven touch is the object read, listing may not be recorded.
  - [ ]* 16.3 Tests per trail state, name and prefix collisions, and property 29 (`test/properties/decoys-selector.properties.test.ts`): no generated selector covers any resource of the plan other than the decoy bucket (same-prefix neighbours included), records reads only, leaves existing selectors unchanged and keeps management coverage. Commit.
- [ ]* 17. Optional: decoy access key _Deferred: whether a call made with a decoy key is recorded could not be verified in the AWS documentation (`unverified-mapping`)._
  - [ ]* 17.1 `remediation/fixes/decoy/decoy-access-key.ts`: IAM user with the decoy tag and no policy, group, attachment or login profile, access key, carrier decoy secret; every proposal `rejected` with `unverified-mapping` until a mapping row for the use of a decoy key is verified with the AWS Documentation MCP server and added to `detection-coverage.md` first (date, URL, `Proves`, sync test). Tests: always rejected; shape recognition of the user and the carrier edge rule. Commit.
- [ ]* 18. Optional: CLI listing _Deferred: the CLI reports paths and fixes; decoy suggestions are shown in the analyst view and the maze._
  - [ ]* 18.1 `apps/cli`: "Decoy suggestions" section after the residual steps (stage 1 only), `--no-decoys`, `decoySuggestions` in `--format json`; never changes the exit code, `--fail-on`, SARIF or the sticky comment; imports only `@hauntedcloud/engine`. Tests and docs line. Commit.
