# Requirements Document

## Introduction
The `detection-coverage` feature answers "Can your logs see the ghost?". After the security graph is built, a separate engine analysis decides, for every edge, whether the step would be RECORDED in a log by the logging resources in the plan, and fills the existing `Edge.logged` field (`true`, `false`, `null` = unknown). Each attack path gets a stealth score and, when every step is known to be unlogged, the label "silent end to end". GuardDuty is not a log: it adds a separate per-step "may be alerted" list that never changes `logged` or stealth. Visibility fixes (the cheapest logging change that makes a silent step visible) are generated through the remediation framework as hardening. The result is shown in the analyst view and in the maze.

Scope: parser support for logging resources, the mapping from edge kinds to log sources (verified against AWS documentation), the detection analysis, path stealth, visibility fixes and their validation, the residual `monitoring` mitigation, `scan()` fields, answer key updates, analyst view badges, maze rendering, tests (unit, property, fixture, Playwright), and `docs/`.

Non-goals: changing edge existence, weight or confidence; changing attack paths, choke points or the minimal fix set; applying any change to a cloud; reading real logs; evaluating log content, retention, alert routing, or whether anyone reads the alerts; honeytoken or decoy suggestions (a later spec); Bedrock narration; organization-wide or cross-account trails (reported as unknown); services not named below (for example ELB access logs, S3 server access logs, Config) until a later spec adds them to the mapping table.

Constraints: follow `.kiro/steering/detection-coverage.md` (vocabulary, tri-state rule, log source ids, mapping table, stealth rule, visibility fixes, wording, properties 17 to 21), `graph-model.md`, `iac-parsing.md`, `remediation.md`, `risk-scoring.md`, `haunted-houses.md` and `game-design.md`, `tech.md` (engine runs in browser and Node, no Node-only APIs, a 500-resource plan scans in under 3 seconds), and `safety.md` (read-only; fixes are patches for review only; LLM output never decides `logged`).

## Glossary
- **Log Source**: a source that records events, one of the ids in `detection-coverage.md` (`cloudtrail-mgmt`, `cloudtrail-data`, `vpc-flow`, `apigw-access`, `bedrock-invocation`).
- **Alert Source**: GuardDuty. It gives `alerts` (finding families that may fire) and never sets `logged`.
- **Logged**: `true` when a verified mapping row says a Log Source in the plan records the edge; `false` when the row is verified AND no log source that could record it is present and enabled in the plan; `null` when the row is unverified or the plan leaves the configuration Unknown (rule "false versus null" in `detection-coverage.md`).
- **Mapping**: a row of the mapping table: edge kind (and subtype where it matters) to Log Source, with a verification date and documentation URL.
- **Step**: all parallel edges between one ordered node pair; its `logged` is the LEAST-logged value of its edges (`false` if any edge is `false`, else `null` if any is `null`, else `true`), because the attacker picks the quietest kind.
- **Stealth**: share of a path's steps whose `logged` is `false`.
- **Silent Step**: a step with `logged === false`.
- **Visibility Fix**: a hardening proposal that makes a Silent Step `true`.

## Requirements

### Requirement 1: Logging resources in the plan
**User Story:** As a cloud engineer, I want the scanner to read my logging setup, so that coverage is judged on what I actually configured.

#### Acceptance Criteria
1. THE parser and AWS mapper SHALL read these resource types and attributes (listed in `detection-coverage.md`, "Reading the plan"): `aws_cloudtrail` (including `enable_logging`, `is_multi_region_trail`, `is_organization_trail`, `include_global_service_events`, `event_selector` with `read_write_type`, `include_management_events` and `data_resource`, and `advanced_event_selector` with `field_selector`), `aws_guardduty_detector` (for alerts), `aws_flow_log`, `aws_api_gateway_stage` access logging, and `aws_bedrock_model_invocation_logging_configuration`. Types missing from `type-map.ts` SHALL be added as `logging` nodes (subtype named after the service), with the attributes the analysis needs kept on the normalized resource.
2. THE parser SHALL apply the documented defaults (for example `enable_logging` true, `include_management_events` true, `read_write_type` `All`) and SHALL keep Unknown values as the Unknown sentinel, never as `true` or `false` (`iac-parsing.md`). A logging attribute that is Unknown SHALL NOT add a finding by itself; it makes the affected edges `null` (Requirement 3).
3. Adding logging nodes SHALL NOT add, remove or change any edge, and SHALL NOT change any existing node id. Logging nodes have no attacker edges. Snapshot impact on `expected.json` SHALL be listed in the design (the fixtures already contain `aws_cloudtrail`).
4. A resource of these types that is not parseable SHALL produce a `warning` diagnostic (never a throw), and the analysis SHALL treat that logging as absent-but-unknown (`null`), not as "no logging".
5. THE engine SHALL use only attributes present in the plan JSON; it SHALL NOT call AWS or read a live account.

### Requirement 2: Mapping from edge kinds to log sources
**User Story:** As a security engineer, I want each mapping to be backed by AWS documentation, so that "logged" is a fact and not a guess.

#### Acceptance Criteria
1. THE mapping SHALL live only in `packages/engine/src/detection/mappings.ts`. Each row SHALL carry: edge kind, optional subtype or target node type, Log Source ids, the condition the plan must prove, the verification date and the documentation URL.
2. EVERY row SHALL be verified with the AWS Documentation MCP server (`search_documentation`, `read_documentation`) before it is used. The verification date and URL SHALL be recorded in the table of `detection-coverage.md` in the same change (done for the first table on 2026-11-18, as the first step of the design). Each row SHALL state what its documentation proves (`true`, `false`, both, or neither). A row with no date and URL, or that proves nothing, SHALL give `null` with reason `unverified-mapping`; a row that proves only `false` SHALL give `null` instead of `true`.
3. WHERE the documentation is unclear or contradictory for an edge kind or subtype, THE row SHALL give `null`, with the question recorded in the table's Documentation cell. It SHALL NOT be resolved by a guess.
4. THE mapping table SHALL cover at least: network exposure (VPC flow logs), API Gateway access logs, `assume`, `pass-role`, `escalate`, `read` and `write` of S3 objects, DynamoDB items, secrets and RDS data, `invoke` of a Lambda function and of a Lambda function URL, `invoke` and `prompt` on Bedrock, and `runs-as` and `credential` (rows that cannot be proven are `null`, with the question recorded). THE alert table (GuardDuty finding families) SHALL be verified the same way.
5. A test SHALL keep `detection-coverage.md` and `mappings.ts` in sync: it parses the table and fails when a row, a source id, a date or a URL differs, or when a code row has no verified cell.
6. A test SHALL fail when a verification date is in the future or the URL is not an `docs.aws.amazon.com` URL.
7. THE design SHALL list, per row, the exact condition for `true` and for `false` (for example region scope of a trail, `read_write_type`, selector match on the bucket) and the reason code returned.

### Requirement 3: Detection analysis
**User Story:** As a user, I want every edge to say whether it would be seen, with the reason.

#### Acceptance Criteria
1. THE engine SHALL export `analyzeDetection(graph, logging, options?)` (a pure function, separate from the graph builder and from the attack path search) returning the Detection Result of every edge (`logged`, `sources`, `reason`) and a copy of the graph with `logged` filled. The input graph SHALL NOT be mutated.
2. THE analysis SHALL set `logged` per the tri-state rule in `detection-coverage.md`: `true` only when a mapped Log Source covers the edge and the plan proves every condition; `false` only when the mapping is verified and the plan proves it does not; otherwise `null`.
3. CloudTrail evaluation SHALL honour: `enable_logging`; multi-region (a trail that is not multi-region covers only its own region, and an edge whose region is not known gives `null`); `is_organization_trail` (a trail outside the plan gives `null` with reason `external-config`); management events included or not; `read_write_type`; event selectors and advanced event selectors that match the target resource (S3 bucket or object prefix, Lambda function, DynamoDB table) and the read or write direction of the edge. An advanced selector the engine cannot evaluate gives `null`.
4. GuardDuty SHALL NOT set `logged`. THE analysis SHALL fill `alerts` per edge from the verified alert table, only when the plan has an `aws_guardduty_detector` with `enable` true; an absent, disabled or Unknown detector lists no alerts. Alerts SHALL NOT change `logged`, stealth or any label.
5. VPC flow log evaluation SHALL use the scope of the flow log (VPC or subnet) against the node's network placement and its `traffic_type` (accepted traffic must be included); a node whose placement is unknown, or a flow log scoped to an interface or with an Unknown scope, gives `null`.
6. API Gateway evaluation SHALL use the access log destination of every stage of the API the edge enters (all stages logged gives `true`; any stage without gives `false`; no stage in the plan gives `null`). Bedrock invocation logging is parsed but no verified row uses it yet, so it never sets `logged`.
7. THE analysis SHALL NOT change an edge's existence, `from`, `to`, `kind`, `technique`, `weight`, `confidence` or `evidence`, nor add or remove nodes or edges. `Edge.logged` SHALL be `null` after `buildGraph` and SHALL be written only by `analyzeDetection`.
8. `scan(input)` SHALL run the analysis once, after the graph is built, and attack paths SHALL carry the filled `logged` values. Attack paths (nodes, edge kinds, weights, ids, order, risk, choke points, minimal fix set) SHALL be identical to a scan without the analysis. `ScanOptions.detection: false` MAY skip it (every `logged` stays `null`).
9. THE analysis SHALL be deterministic (same input, same output including order), SHALL NOT use Node-only APIs, and SHALL stay inside the 3 second budget for a 500-resource plan.
10. A result SHALL carry the source ids and a reason code (`detection-coverage.md`) for every edge, so the UI and tests show why.

### Requirement 4: Stealth score and silent paths
**User Story:** As a user, I want one number and one label per path saying how visible the attacker is.

#### Acceptance Criteria
1. FOR every attack path, `scan()` SHALL return `detection` with `stealth` (silent steps / all steps, 0 to 1), `silentSteps`, `loggedSteps`, `unknownSteps` and `label` (`silent end to end`, `visibility unknown`, or none), per `detection-coverage.md` ("Path result"). Unknown steps SHALL count only in `unknownSteps`.
2. THE label `silent end to end` SHALL be set only when every step is `false`. A path with at least one unknown step SHALL NOT be labelled silent.
3. THE step value SHALL be the least-logged value of the step's edges (`false` if any is `false`, else `null` if any is `null`, else `true`), computed by one function in `collapse.ts` that replaces the use of the primary edge's `logged` in `attack-paths.ts`. `detection` SHALL list the steps in path order as `steps[{ from, to, kind, logged, sources, alerts, reason }]`. A test SHALL show that a step with a `read` edge that is not logged and a `write` edge that is logged on the same node pair is `false`, and that permuting the edges never changes the value.
4. THE stealth number and `alerts` SHALL NOT feed risk, ranking, choke points or the minimal fix set. It is displayed only.
5. Zod schemas for the new fields SHALL be exported and the public API (`packages/engine/src/index.ts`) SHALL export `analyzeDetection`, `pathDetection`, and the result types and schemas.

### Requirement 5: Visibility fixes (hardening)
**User Story:** As a user, I want the cheapest logging change that makes a silent step visible, as a patch I can review.

#### Acceptance Criteria
1. THE engine SHALL provide Visibility Fix generators in `packages/engine/src/remediation/fixes/` (ids in `detection-coverage.md`: `trail-data-events-s3`, `trail-data-events-lambda`, `trail-data-events-dynamodb`, `trail-enable-logging`, `flow-log-add`, `apigw-stage-access-log`; none for GuardDuty or Bedrock, which cannot make a step `logged`), following the generator contract, patch ops, parameters, output modes and snippet/diff rules of `remediation.md`. A generator used by a mapping row that is `null` SHALL NOT exist.
2. A Visibility Fix SHALL be hardening: it removes no edge, closes no path, is never part of a `minimalFixSet` or a fix-all selection, and never counts as closing a residual step.
3. FOR a Silent Step THE engine SHALL offer the cheapest candidate by the rule in `detection-coverage.md` (fewest new resources, then edit before enable before create, then generator id). WHEN the fix would need a value the plan does not have (a log bucket for a new trail), THE proposal SHALL be `needs-parameters` and show a placeholder; the engine SHALL NOT invent a bucket name or ARN.
4. THE fix for the Manor's silent final step SHALL be an S3 data event selector on the existing trail (`trail-data-events-s3`), scoped to the target bucket, not to all buckets, unless the user supplies a broader value.
5. VALIDATION (the same re-scan and prove mechanism as `remediation.md`) SHALL add `detection` to its result: `silentStepsBefore` and `silentStepsAfter`, and for each listed path `stealthBefore` and `stealthAfter`. FOR a Visibility Fix, THE targeted path's stealth after SHALL be lower than before; otherwise the validation SHALL be `flagged` with `no-visibility-gain`.
6. A Visibility Fix SHALL NOT change reachability, min cut cost, exposed sensitivity, blast radius or the attack paths; validation SHALL report these as unchanged. Adding a resource that adds an edge SHALL show the `adds-edge` warning.
7. THE text a visibility fix shows SHALL say what it records and what it does not (for example "records S3 object reads on this bucket; it does not alert anyone"). It SHALL NOT claim the attacker would be stopped.
8. NOTHING SHALL be applied to a cloud; the patch is a downloaded file (`safety.md`).

### Requirement 6: Residual steps get a monitoring mitigation
**User Story:** As a user with a step I cannot close, I want to know whether I would see it.

#### Acceptance Criteria
1. THE `monitoring` mitigation of every residual step SHALL be derived from the step's detection result and SHALL replace the "planned: detection coverage" placeholder: logged false gives the Visibility Fix text with `ref` = the generator id and `available: true`; logged true gives "already recorded by <sources>" with `available: false`; logged null gives "logging for this step cannot be determined from the plan (<reason>)" with `available: false`.
2. WHEN the step has `alerts`, THE text SHALL add that GuardDuty may alert (the finding family). THE `hardening` entries and the `decoy` "planned" entry SHALL stay unchanged, and the mitigation order SHALL stay hardening, monitoring, decoy.
3. THE existing remediation tests and snapshots that contain the placeholder text SHALL be updated in the same change; no other text SHALL change.

### Requirement 7: Property-based tests
**User Story:** As a maintainer, I want properties that hold for any plan.

#### Acceptance Criteria
1. WITH fast-check (at least 100 runs, printed seed), THE suite SHALL check properties 17 to 22 of `detection-coverage.md`:
   - adding a logging resource never turns a `true` edge into `false` or `null`, and adding a GuardDuty detector never changes any `logged`;
   - a step's `logged` is the least-logged of its edges, independent of edge order (property 22);
   - the analysis changes nothing in the graph except `logged` (existence, weight, confidence, kind, evidence) and nothing in attack paths, choke points or the minimal fix set;
   - determinism under shuffled input order of the FULL resource set (and nested lists);
   - `stealth` is in [0, 1], and the label rules hold (silent only when all steps are `false`);
   - applying a Visibility Fix makes its targeted step `true`, never lowers the `true` count, and never changes attack paths.
2. ADDITIONALLY: a plan with no logging resource at all gives no `true` edge; enabling `enable_logging: false` on every trail gives the same result as no trail; an Unknown logging attribute never yields `false` for the edges it might cover.
3. THE generators SHALL produce plans with several trails (multi-region and not), selectors with and without matching resources, disabled detectors, and logging resources that appear in no mapping.
4. EACH property test SHALL name the numbered property it covers.

### Requirement 8: Unit tests per Log Source
**User Story:** As a maintainer, I want each log source's rules tested on small hand-written plans.

#### Acceptance Criteria
1. THERE SHALL be one test file per Log Source under `packages/engine/test/detection/` (`cloudtrail-mgmt`, `cloudtrail-data`, `vpc-flow`, `apigw-access`, `bedrock-invocation`) and one for alerts (`guardduty`), each covering at least: covered (`true`), source absent (`false`), source disabled, scope mismatch, an Unknown attribute (`null`), and a row that proves nothing or only `false` (`null`). THE `false` versus `null` rule SHALL have a test per example of the steering rule (a `network` step with no `aws_flow_log` is `false`; an S3 read with a trail lacking data events is `false`; an unverified row and an Unknown attribute are `null`).
2. THE CloudTrail data events test SHALL cover S3, Lambda and DynamoDB, `event_selector` and `advanced_event_selector`, read-only and write-only selectors, bucket-scoped and all-bucket selectors, multi-region and single-region trails, and an organization trail.
3. THE parser tests SHALL cover each new resource type and its defaults and Unknown values.
4. THE mapping sync test (Requirement 2.5) and the wording test (Requirement 10) SHALL be part of the suite.

### Requirement 9: Fixtures and answer keys
**User Story:** As a maintainer, I want the haunted houses to prove the logic.

#### Acceptance Criteria
1. THE answer key schema (`fixtures/haunted-houses/expected.schema.json`) SHALL gain three REQUIRED per-path fields (all three keys are updated in the same change): `logged`, the expected value per step (array aligned with `edgeKinds`, each `true`, `false` or `null`) and the expected `stealth` and `label`. The schema SHALL stay the single source of truth; `haunted-houses.md` SHALL be updated first with only the rules the schema cannot express (alignment with `edgeKinds`, derivation of `stealth`).
2. THE keys of all three houses SHALL list `logged` for every path step, derived by reading each house's `main.tf` logging resources and the verified mapping table (`false` versus `null` rule), never by running the new code and copying its output. The Manor, Asylum and Possessed Lab `main.tf` files SHALL NOT be changed for this spec.
3. THE Manor's final `read` step on `data:aws_s3_bucket.customers` SHALL be `false` (trail without data events). THE label of the Manor path SHALL follow from the verified table and its `main.tf` (rule, not story): by the 2026-11-18 table it is `[false, null, false]` (no flow log; the `runs-as` row is `null`, so the path is `visibility unknown`, not `silent end to end`). The key SHALL state each step and its `notes` SHALL explain the result. IF a later verification turns the `runs-as` row into `false`, THE key and the story change with the table; no rule is changed to reach a label.
4. NO attack path, entry point, crown jewel, choke point, minimal fix set, `fixCost` or `totalWeight` in any key SHALL change. A test SHALL fail if any of them differs from before.
5. THE fixture test SHALL scan each house and compare `logged`, `stealth` and `label` per path step with the key exactly. A mismatch SHALL print the house, path and step, and SHALL be reported and discussed, never fixed by editing the key silently.
6. A fixture change needed to exercise a case (a house with a GuardDuty detector, flow logs, or a data-event selector) SHALL be made in `main.tf` and regenerated with `npm run fixtures:plan`, SHALL NOT alter attack paths, and SHALL be listed with its snapshot impact in the design. Rules SHALL NOT be tuned to match keys (`no-rules-tuned-to-answer-keys`).
7. `npm run snapshots` MAY rewrite the `logged` fields (review aid, `--check` reports a difference); the keys remain the contract.
8. THE three houses SHALL cover between them at least one `true`, one `false` and one `null` step. By the 2026-11-18 table they do without a fixture change (Asylum and Possessed Lab secret reads are `true` through the single-region trail in the provider region; the Manor's network and S3 steps are `false`; `runs-as` steps are `null`). A test SHALL assert this coverage, so a change to the table that removes a state is reported.

### Requirement 10: Analyst view
**User Story:** As an analyst, I want to see which steps are visible and how stealthy each path is.

#### Acceptance Criteria
1. THE edge detail panel (`EdgeDetails`) SHALL show a badge `Logged`, `Not logged` or `Unknown`, the Log Source names (for example "CloudTrail data events") and the reason as text. Shape or icon SHALL differ per state; colour is never the only carrier.
2. THE attack paths panel (`AttackPathsPanel`) SHALL show, per path, `Stealth <n>%` and the label `Silent end to end` or `Visibility unknown` when set, and a per-step list of the three states, all from the engine result. WHEN a step has `alerts`, THE UI SHALL show a separate `May be alerted` badge with the finding family; it is never merged with the logged badge and never changes the stealth text.
3. THE graph view SHALL mark each unlogged edge distinctly from logged and unknown ones (a line style, not only a colour), and the legend SHALL explain the three states. New colours or line styles SHALL be tokens in `game-design.md` (added first), consumed through `tokens.ts`, with the contrast test extended.
4. THE Fix tab SHALL show Visibility Fixes in a "Hardening" group, never inside "Fix all", with the validation's stealth before and after for the targeted path as text.
5. THE UI SHALL compute no detection result itself; it maps engine fields to text and styles. A test SHALL fail if analyst code reads logging resources or contains its own mapping from edge kind to log source.
6. Plan-derived strings SHALL be rendered as text only; the UI SHALL NOT claim an unknown step is safe or visible.
7. ONLY existing placeholder-free panels SHALL change; other panels, their props contracts and the "Detection" wording of `analyst-view` placeholders SHALL stay unless this requirement names them.

### Requirement 11: Maze
**User Story:** As a player, I want to see the corridors where the ghost leaves no trace.

#### Acceptance Criteria
1. THE maze SHALL render a corridor whose step has `logged === false` as an "invisible ghost corridor" (a distinct, non-colour-only style, such as a faded dashed floor with a label for screen readers), and a corridor with `logged === true` or `null` as usual. The theme names SHALL exist only in `apps/web/src/game/theme.ts`; the Model and the engine use `logged`.
2. WHEN the ghost moves on an unlogged corridor, THE ghost SHALL be translucent (alpha from `constants.ts`, not a literal). On logged and unknown corridors it SHALL be opaque.
3. THE Model SHALL read the step's `logged` from the engine result through the existing corridor collapse rule (primary edge). No traversal or logging logic SHALL be added to the game code.
4. THE new constants (alpha, style) SHALL be added to the "Maze game values" table of `game-design.md` first and live only in `apps/web/src/game/model/constants.ts`.
5. THE corridor and ghost state SHALL be exposed to screen readers as text ("not logged"), and reduced-motion settings SHALL be respected (no new animation required to understand the state).
6. AN unlogged corridor SHALL NOT change score, par, reveal, blast radius or choke point behaviour.
7. A game model unit test SHALL assert that corridors take their `logged` state from the engine result for the three houses, and a theme test SHALL assert the new name mapping and that no Halloween name appears in engine code.

### Requirement 12: Playwright tests
**User Story:** As a maintainer, I want an end-to-end check of the signature demo moment.

#### Acceptance Criteria
1. A Playwright test SHALL load the Manor, open its attack path, and check that the final S3 read step shows `Not logged` with the engine's reason and that the path shows the stealth value the engine returns for it (computed in the test through the engine).
2. THE test SHALL then open the Fix tab, select the Visibility Fix for that step, validate and approve it (the existing flow, no write to disk or cloud), and check that the step now shows `Logged`, the validation shows stealth before and after with after lower, and the attack paths are unchanged.
3. THE test SHALL check that an unlogged corridor in the maze is rendered with the invisible-corridor state through the existing e2e hook (`window.__hcTest`, e2e build only), and the ghost state on it is translucent.
4. THE tests SHALL use the e2e hook pattern already in use and SHALL NOT depend on the network.

### Requirement 13: Documentation, steering and safety
**User Story:** As a judge or contributor, I want the rules and the evidence written down.

#### Acceptance Criteria
1. THE steering files SHALL be updated BEFORE the design: `detection-coverage.md` (created), `graph-model.md` and `remediation.md` (updated with this requirements document), and `haunted-houses.md` and `game-design.md` before their code.
2. `docs/DETECTION_COVERAGE.md` SHALL describe what is computed, the tri-state rule, the verified mapping table with dates, the stealth rule, and the Manor example.
3. `docs/KIRO_USAGE.md` SHALL record that the mapping was verified with the AWS Documentation MCP server (dates and pages).
4. NO Halloween name SHALL appear in engine code, analyst view code or this feature's tests; theme names stay in `theme.ts` and docs.
5. `safety.md` SHALL hold: read-only, no write to any account, fixtures not applied, LLM output never decides `logged`, and the narrator MAY only explain a result.

## Decisions (confirmed in review, 2026-11-18)
1. `false` versus `null`: `false` = verified row AND no possible log source present or enabled in the plan; `null` = unverified row or Unknown configuration (`detection-coverage.md`, "false versus null").
2. A collapsed step takes the least-logged value of its edges; `collapse.ts` is changed accordingly.
3. GuardDuty never sets `logged`. It gives a separate `alerts` list, shown as "may be alerted", that never affects stealth.
4. `null` is never counted as silent; a path with unknown steps is `visibility unknown`.
5. Visibility Fixes are hardening, never in a fix set; cheapest candidate rule in `detection-coverage.md`.
6. The region of a resource is unknown unless the plan states it; a single-region trail then gives `null`.
7. The answer keys get per-step `logged` plus per-path `stealth` and `label`, derived by hand from `main.tf` and the verified table. No `main.tf` of a house changes.
8. The Manor is NOT "silent end to end" under the verified table: its `runs-as` step is `null` (docs do not say whether CloudTrail records IMDS credential retrieval; VPC flow logs explicitly exclude `169.254.169.254`). The story is "visibility unknown, with two unlogged steps", not a rule change.

## Points for the design to settle (not blocking requirements)
- The `NormalizedResource` field that carries the logging facts into `scan()`, and the placement (VPC, subnet) and region facts the mapper records.
- How `scan()` orders annotation and path search so paths carry `logged` without changing them.
- How a new trail's log bucket is parameterised, and the exact edit ops for each visibility fix.
- The shape of `detection` in validation, and its cost inside the performance budget.