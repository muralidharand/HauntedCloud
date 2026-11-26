# Requirements Document

## Introduction
The `lantern-traps` feature is deception for risk that cannot be fixed. Some steps of an attack path have no generator (a residual step), and some choke points are expensive. For those, the engine suggests a decoy (honeytoken) on the attacker's route, generates it as Terraform through the existing remediation framework, and proves with the detection-coverage mapping that touching the decoy would be recorded and that an alarm is wired. A decoy whose touch step no log can see is rejected ("a trap no log can see is no trap"). Each suggestion reports the detection change with two metrics: `firstLoggedStep` (recorded) and `firstAlertedStep` (someone is told), before and after.

One decoy kind is required, a generator of category `decoy`: the decoy secret (Secrets Manager), end to end (generator, alert wiring, shape check, proof, validation, analyst view, maze lantern, Playwright). Two more kinds are optional `(*)` and outside the required path: the decoy bucket (S3, with its scoped selector logic) and the decoy access key (IAM user with no permissions). Every decoy is tagged `hauntedcloud:decoy = "true"`, grants no access to any real resource, and is never a crown jewel. Alert wiring (the logging the decoy needs, an EventBridge rule and an SNS topic) is generated with it. In the analyst view the decoy has Terraform, Check and Approve as a fix has. In the maze an approved decoy is a jack-o'-lantern in the holder's room, and "Watch the ghost" lights it with "attacker detected at step N" and "alarm at step N".

Scope: the decoy node model and recognition, the secret generator and its alert wiring, placement and decoy routes, the two metrics, validation (flags and properties), the residual `decoy` mitigation, `scan()` fields, the possessed-lab answer key entry, analyst view, maze, tests (unit, property, fixture, Playwright), docs; optional `(*)`: the bucket decoy with its scoped selector (property 29), the access key decoy and the CLI listing.

Non-goals: applying anything to a cloud; reading real logs or alerts; proving anyone reads the alert or that EventBridge delivery is guaranteed (the service documents best-effort delivery); decoys that give any real access; decoys for compute, network or database nodes; GuardDuty or Macie wiring; automatic decoy placement on every step; changing attack paths, choke points, fix sets, fix costs or any existing answer key field; the PR bot; Bedrock narration beyond explaining the result.

Constraints: follow `.kiro/steering/decoys.md` (vocabulary, kinds, scoped logging, alert wiring, verified facts, placement, metrics, validation, properties 23 to 29), `remediation.md`, `detection-coverage.md`, `graph-model.md`, `iac-parsing.md`, `haunted-houses.md`, `game-design.md`, `tech.md` (engine runs in browser and Node, no Node-only APIs, a 500-resource plan scans in under 3 seconds) and `safety.md` (read-only; patches for human review; no real secrets; LLM output never decides anything). Engine and tests use "decoy" and "honeytoken"; the Halloween names live only in `packages/theme/src/theme.ts`, the UI and docs.

## Glossary
- **Decoy**, **Holder**, **Decoy Route**, **Touch Step**, **Trap Rule**, **Recorded versus Alerted**: as in `decoys.md`.
- **Residual Step**: a step of a fix-all selection that no generator can close (`remediation.md`).
- **Alert Route**: the SNS topic, topic policy, EventBridge rule and target generated with a decoy.
- **Detected At Step**: the 1-based position of the Touch Step in the Decoy Route when it is `logged === true`.
- **First Alerted Step**: the 1-based index of the first step of a path whose `alert` is set (`alarm` or `may-alert`); `null` when none.
- **Scoped Selector**: the one CloudTrail data selector that covers the decoy bucket and nothing else.

## Requirements

### Requirement 1: Decoy nodes in the graph
**User Story:** As an engineer, I want decoys to appear in the scan without ever becoming a target or a path.

#### Acceptance Criteria
1. THE mapper SHALL recognise a decoy: a resource that carries the tag `hauntedcloud:decoy = "true"` AND has the decoy shape of `decoys.md` (a secret whose version value comes by reference from `aws_secretsmanager_random_password`; a bucket with no object, policy, ACL, notification or replication resource; optional `(*)` a user with no policy, attachment, group membership or login profile). A recognised decoy becomes a node with `decoy: true`, `sensitivity` 0, never a crown jewel, never an entry point.
2. A tagged resource that fails the shape check SHALL be treated as a normal resource and add the warning `decoy-shape-mismatch`. A tag SHALL NOT hide a real resource from the scan. Every recognised decoy SHALL add one info diagnostic `decoy-recognised` naming its address.
3. THE sensitivity tag rule and the secret default sensitivity SHALL NOT apply to a recognised decoy.
4. Decoy nodes SHALL NOT appear in `attackPaths`, `chokePoints`, `minimalFixSet`, fix costs, `exposedSensitivity`, reachability counts or the node counts of the blast radius. The blast radius result SHALL gain the OPTIONAL field `decoyCount` (decoys reached, counted separately); every existing field SHALL keep its meaning and value. No edge SHALL leave a decoy.
5. THE loader SHALL ignore the data source `aws_secretsmanager_random_password` with no warning, and its redaction sentinel SHALL gain the optional `ref` (`{ redacted: true, ref?: string }`, the reference address only, never a value). A secret value that comes by reference from that data source SHALL NOT produce a secret-leak finding, and its value SHALL never reach the mapper, a finding, evidence or a diagnostic (`iac-parsing.md`).
6. THE graph model SHALL gain the optional `decoy` field with the zod schema updated; existing graphs and the three answer keys SHALL be unchanged; `graph-model.md` and `iac-parsing.md` are updated first (done).
7. `scan()` SHALL return `decoys: [{ node, kind, holder, route, logged, detectedAtStep, alertWired, firstAlertedStep }]` for every decoy in the plan, with the warning `blind-decoy` when `detectedAtStep` is `null`.

### Requirement 2: Decoy generators
**User Story:** As a cloud engineer, I want a reviewable Terraform patch for each kind of decoy.

#### Acceptance Criteria
1. THE engine SHALL provide the generator `decoy-secret` (required) and `(*)` `decoy-bucket` under `remediation/fixes/decoy/`, following the generator contract, patch ops, parameters, output modes and snippet/diff rules of `remediation.md`, with the new `category` field set to `decoy` (existing generators declared `fix` or `hardening`; no behaviour change).
2. `decoy-secret` SHALL add a Secrets Manager secret with a tempting name and the decoy tag, and a secret version whose value is the `random_password` attribute of an `aws_secretsmanager_random_password` data source (password length 32). No literal secret value SHALL appear in any proposal, diff, snippet, plan digest or fixture, and the docs SHALL say the generated value is stored in Terraform state.
3. `(*)` `decoy-bucket` SHALL add an empty S3 bucket named `<namePrefix>-backups-prod` with the decoy tag and a public access block (all four flags true), and SHALL include the Scoped Selector edit of Requirement 3. It SHALL NOT add an object, a bucket policy or an ACL.
4. `(*)` `decoy-access-key` MAY be implemented after the required path: an IAM user with the decoy tag and NO policy, group, attachment or login profile, an access key, and a carrier decoy secret. UNTIL a mapping row for the use of a decoy key is verified (`detection-coverage.md` rules), EVERY proposal of this kind SHALL be `rejected` with `unverified-mapping`. Nothing else in this spec depends on it.
5. THE holder SHALL receive access through one new `aws_iam_role_policy` that allows only the actions in the kinds table of `decoys.md` on the decoy, with LITERAL ARNs (`remediation.md`, parameters). A holder that already has an unconditional `allow` on the decoy SHALL get no policy (`already-readable`). A statement SHALL NOT name any real resource.
6. Tempting names SHALL come from parameters with a plan-derived suggestion (`name`, `namePrefix`) validated by the parameter validators (new kinds `secret-name`, `email`, `account-id`, `region`; `s3-bucket-name` for the bucket). A name that collides with an existing resource SHALL be rejected (`name-collision`). A bucket prefix with no suggestion SHALL give `needs-parameters` with `<NAME_PREFIX>`; the account id and region of literal ARNs SHALL come from the plan, and when absent or ambiguous the proposal SHALL be `needs-parameters` (never a default).
7. EVERY added resource that supports tags SHALL carry `hauntedcloud:decoy = "true"`. NO decoy SHALL reference a real resource except the holder (policy target) and the trail (bucket decoy).
8. Generators SHALL be pure and deterministic, SHALL use only existing patch ops plus `add-resource` and the `insert-block` text edit for the trail, and SHALL never mutate their input. A test SHALL scan every generated patch with the repository secret-scan rules and fail on any literal credential.
9. DECOY proposals SHALL NOT be part of a `fixSet`, a `minimalFixSet`, Fix all or any selection except `decoy`, and SHALL NOT count as closing a residual step.

### Requirement 3: Alert wiring (required) and scoped logging (optional)
**User Story:** As a defender, I want the decoy to be seen and to ring a bell, at near-zero cost.

#### Acceptance Criteria
0. FOR the required `decoy-secret`, THE engine SHALL NOT edit any existing trail. A trail that does not record the touch event (disabled, organization, region mismatch, management events excluded, or `read_write_type` `WriteOnly`, because `GetSecretValue` is a read event) SHALL make the proposal `rejected` with `unlogged-trap`; the reason text SHALL name the cause and say what would make the step visible, without proposing to change the user's trail. With no trail in the plan the proposal SHALL include a minimal trail (management events, single region, no global events) whose log bucket is a required parameter (`needs-parameters`).
1. `(*)` THE decoy bucket's data events SHALL be recorded by ONE Scoped Selector: `eventCategory` Data, `resources.type` `AWS::S3::Object`, `resources.ARN` equals the bucket ARN and starts with the bucket ARN plus `/`, `readOnly` true. THE engine SHALL NEVER enable trail-wide or all-bucket data events, SHALL NOT write a selector for a prefix that can match another bucket, and SHALL leave every existing selector of the trail unchanged.
2. `(*)` THE edit per trail state SHALL be that of the table in `decoys.md`: append the selector to a trail with advanced selectors; for a trail with no selector add an advanced management selector (management coverage unchanged) plus the Scoped Selector; for a trail with classic selectors append one classic `event_selector` scoped to the bucket (AWS allows classic or advanced selectors on one trail, not both, so converting the user's selectors is not done); a disabled, region-mismatched or organization trail is NOT edited (`rejected`, `unlogged-trap`); with no trail, a minimal single-region trail whose only selector is the Scoped Selector, with the log bucket as a required parameter (`needs-parameters`; the engine never invents a bucket).
3. `(*)` A test (property 29) SHALL fail when any generated selector covers a resource of the plan other than the decoy bucket (neighbours with the same name prefix included), records writes, or changes an existing selector.
4. EVERY decoy proposal SHALL generate its Alert Route: `aws_sns_topic`, `aws_sns_topic_policy` (literal topic ARN, condition on the literal rule ARN), `aws_cloudwatch_event_rule` (pattern and `state` per kind), `aws_cloudwatch_event_target`. The secret rule SHALL use state `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS` (read-only management events), the bucket rule `ENABLED` (data events). A proposal for a plan whose stated AWS provider constraint allows a version before 5.27.0 SHALL be `rejected` (`provider-too-old`).
5. THE optional parameter `alertEmail` SHALL add an email `aws_sns_topic_subscription`. WITHOUT it, validation SHALL show the warning `no-subscriber` (never a flag) and the card SHALL say nobody is subscribed yet.
6. THE event names, event source, rule state and trail requirement of each kind SHALL be those verified on 2026-11-20 and recorded with their URLs in `decoys.md` ("Verified facts"). A kind or behaviour that is not verified SHALL be rejected or stated as a caveat on the card (the access key; the listing of a standard bucket).
7. THE mapper SHALL read the alert route resource types as `logging` nodes (subtype `alert-route`, no edges) with the facts the wiring check needs, SHALL add no edge and change no existing node or finding, and SHALL report an unparseable resource as a warning with `alertWired` `null`.
8. `alertWired` SHALL be `true` only when the rule is enabled with the required state, its pattern names the decoy's event source, event names and identifier, a target points at a topic of the plan, the topic policy allows the events service from this rule, and the touch step is `logged === true`; `false` when any is missing; `null` when a pattern or policy is Unknown. A proposal whose patched scan has `alertWired` other than `true` SHALL be rejected (`decoy-unwired`).
9. THE engine SHALL NOT claim that an alert would be read or that the attacker would be stopped; wording is "recorded" and "alarm wired".

### Requirement 4: Trap rule (the proof)
**User Story:** As a user, I want proof that touching the decoy is visible, or no decoy.

#### Acceptance Criteria
1. THE decoy SHALL be added to the patched model and the Touch Step read from the result in two stages with one evaluator: the suggestion listing runs the patched model through `mapAndLink`, `buildGraph` and `analyzeDetection` (the detection pass `scan()` itself runs), and Check re-scans the patched model; both stages SHALL agree on status, route `logged`, `alertWired` and both metrics (a test asserts it). The proof SHALL use the unchanged detection-coverage mapping and the same `stepLogged` rule; no decoy-specific logging logic SHALL decide `logged`.
2. A proposal whose Touch Step is `false` or `null` after the patch SHALL have status `rejected` with reason `unlogged-trap` and the flag `unlogged-trap`, and SHALL NOT be validated, approved or downloaded as a ready patch. The reason text SHALL say "a trap no log can see is no trap" and name the missing log source.
3. FOR `decoy-secret` the touch event is a Secrets Manager API call (`cloudtrail-mgmt` row); FOR `decoy-bucket` it is an S3 object read (`cloudtrail-data` row) recorded through the Scoped Selector. This spec SHALL add no mapping row; a future row (the access key) follows the rules of `detection-coverage.md` (date, URL, `Proves`, sync test) and is added to the steering table first.
4. THE engine SHALL NOT return `true` for a decoy step on the strength of the alert route alone: alerts never set `logged`.

### Requirement 5: Placement and the detection change
**User Story:** As a defender, I want the decoy where the attacker will stumble on it, and the gain in numbers.

#### Acceptance Criteria
1. THE engine SHALL list decoy suggestions automatically for each Residual Step of a fix-all result, and on request for a choke point the user selects (the top choke points of the scan are offered). No other source SHALL produce a suggestion; a house whose fix-all leaves no residual step SHALL list none.
2. FOR a step, THE top path SHALL be the best-ranked attack path containing it, and the holder SHALL be the earliest identity node of that path at index greater than or equal to the step's `from` index. WHEN there is none, THE step SHALL have no decoy (`no-holder`) with that reason as text.
3. EACH suggestion SHALL report: `step` (`from|to`), `holder`, `kind`, `status` (`ready`, `needs-parameters`, `rejected`), reason, `touchStep`, `detectedAtStep`, `alertWired`, and `paths`: one entry for EVERY listed path that contains the holder (the top path first), each with `decoyRoute`, the route's per-step `logged`, `before` and `after` as `{ firstLoggedStep, firstAlertedStep }`, and `gain` per metric (`new`, `earlier`, `same`). The "after" value of a path SHALL be the smaller non-null of the path's own value and its decoy route's value.
4. THE text SHALL say when the real step is already recorded and the decoy adds only the alarm, and SHALL NOT claim a gain it does not have.
5. AT MOST one suggestion per kind per step SHALL be produced, ordered by `detectedAtStep` ascending (rejected last), then by kind order `decoy-secret`, `decoy-bucket`, `decoy-access-key`, then by name.
6. THE holder SHALL be the only identity that can read the decoy; the proposal SHALL NOT widen any other identity or group.

### Requirement 6: First alerted step
**User Story:** As a defender, I want to know when someone is told, not only when a log line exists.

#### Acceptance Criteria
1. EVERY path result of `scan()` SHALL gain `firstAlertedStep` and `firstAlertedBasis`, and every step an `alert` (`{ basis: 'alarm' }`, `{ basis: 'may-alert', families }` or `null`), per `decoys.md` and `detection-coverage.md`. A step is alerted by an alarm only when its target is a decoy, it is `logged === true` and the decoy's `alertWired` is `true`; it is `may-alert` only from the GuardDuty `alerts` of a verified row with an enabled detector. THE two metrics SHALL stay separate: `firstAlertedStep` SHALL NOT change `logged`, `stealth`, the label or `firstLoggedStep`, and SHALL feed no risk, ranking, choke point or fix set.
2. A path without a decoy or GuardDuty row SHALL have `firstAlertedStep` `null`; the answer keys SHALL NOT store it for real paths (a test derives it from the keys' data where needed).
3. FOR the possessed lab suggestion the engine SHALL report: P2 `firstLoggedStep` `null` to 4 and `firstAlertedStep` `null` to 4; P3 `firstLoggedStep` 4 to 4 (`same`) and `firstAlertedStep` `null` to 4 (`new`).
4. THE analyst view and the maze SHALL show both metrics: "first seen at step N" and "alarm at step N" (or "may alert at step N" for basis `may-alert`); a `null` value SHALL read "not seen in the logs we can confirm" / "no alarm".
5. Zod schemas for the new fields SHALL be exported; the public API SHALL export the new types and `proposeDecoys`.

### Requirement 7: Validation and the properties
**User Story:** As a maintainer, I want decoys to be provably harmless to the analysis.

#### Acceptance Criteria
1. VALIDATION SHALL reuse the remediation validation (apply ops, `mapAndLink`, `scan`, compare) and add `decoy` to its result per `decoys.md`. Flags `unlogged-trap`, `decoy-unwired` and `decoy-changes-real` SHALL block approval and SHALL NOT be overridable. The warning `no-subscriber` SHALL not block.
2. `decoy-changes-real` SHALL be set when any real edge is added, removed or changed, the set of reachable real nodes or the crown jewel set changes, an attack path, choke point or minimal fix set differs, a real edge's `logged` is lowered, or a written selector covers a non-decoy resource.
3. THE approval rules (`planDigest`, stale validation) SHALL be those of `remediation.md` unchanged, and a decoy SHALL never be approved by a validation of another plan.
4. WITH fast-check (at least 100 runs, printed seed), THE suite SHALL check properties 23 to 29 of `decoys.md`, each test naming its property: (23) real reachability, reachable crown jewels, exposed sensitivity, blast radius (real fields) and min cut unchanged; (24) attack paths, choke points and minimal fix set deep-equal; (25) no real edge added, removed or changed, no `logged` lowered; (26) accepted proposals have the touch step `true`, matching `detectedAtStep`, `alertWired` `true`, and `firstAlertedStep` equal to it, while an unlogged trap is always rejected; (27) a decoy is never a crown jewel, a tag on a non-decoy shape never exempts it, generation is deterministic and pure, a second pass gives no new suggestion; (28) `firstAlertedStep` bounds, basis and independence; `(*)` (29) scoped selectors cover the decoy only, reads only, existing selectors unchanged (optional with the bucket decoy).
5. THE generators SHALL produce plans with trails (multi-region and not, with advanced, classic and no selectors, disabled, organization), holders (ordinary and admin-equivalent), colliding names, several secrets and buckets with and without common prefixes, buckets with the same name prefix as the decoy, tagged non-decoy shapes, and alert route resources that are complete, partial or Unknown.
6. A no-op case SHALL be tested: a plan with no residual step and no selected choke point yields no suggestion and an unchanged scan.

### Requirement 8: Residual mitigation and fix-all
**User Story:** As a user with a step I cannot close, I want the decoy offered where I read the other mitigations.

#### Acceptance Criteria
1. THE `decoy` mitigation of every residual step SHALL be derived from its best suggestion and SHALL replace the "planned: decoy traps" placeholder: a ready suggestion gives the text of `decoys.md` with `ref` = the generator id and `available: true`; a rejected or missing suggestion gives the reason with `available: false`. The order hardening, monitoring, decoy SHALL NOT change.
2. EXISTING remediation tests and snapshots that contain the placeholder SHALL be updated in the same change; no other text SHALL change.
3. THE fix-all result SHALL still never claim "no route remains" and SHALL NOT count decoys in `jewelsAfter`, `minCut` or any other number.

### Requirement 9: Fixtures and answer key
**User Story:** As a maintainer, I want the possessed lab to prove the logic with numbers written by hand.

#### Acceptance Criteria
1. `haunted-houses.md` is updated first (done), then `expected.schema.json` gains the OPTIONAL `decoySuggestions` definition (first fixture task, before the key).
2. THE possessed-lab key SHALL gain one suggestion for the residual route `entry:aws_lb.web|compute:aws_ecs_service.legacy`: kind `decoy-secret`, holder `identity:aws_iam_role.task` (the ECS task role), name `lab/prod/db-admin-backup` (the only secret is `lab/prod/partner-keys`, so the suggestion is its directory plus `db-admin-backup`), decoy node `secret:aws_secretsmanager_secret.decoy_secret_task`, status `ready`. Values derived by hand from `main.tf` and the verified mapping: the decoy route for P2 and P3 is `internet`, `entry:aws_lb.web`, `compute:aws_ecs_service.legacy`, `identity:aws_iam_role.task`, the decoy; `loggedRoute` `[false, false, null, true]` (the secret read is recorded by the single-region trail in the provider region, as the partner-keys read in P3); `after.firstAlertedStep` 4. P2: `before` `{ null, null }`, `after` `{ 4, 4 }`. P3: `before` `{ 4, null }`, `after` `{ 4, 4 }`. The note SHALL state that no identity exists earlier on the route, so the earliest holder is the task role reached at step 3 and the decoy is touched at step 4, and that for P3 the decoy adds the alarm, not an earlier sighting.
3. MANOR and ASYLUM keys SHALL be unchanged and a fixture test SHALL assert their fix-all leaves no residual step and the engine lists no suggestion.
4. NO attack path, entry point, crown jewel, choke point, minimal fix set, `fixCost`, `totalWeight`, `logged`, `stealth` or `label` in any key SHALL change, and no house `main.tf` or `plan.json` SHALL change (the decoy exists only as a suggestion; a plan with a decoy cannot be generated offline because the data source calls the AWS API at plan time, so tests use hand-written inputs and say so). A frozen snapshot of the keys before the change SHALL guard this.
5. THE fixture test SHALL compare the engine's suggestion with the key field by field and print house, step and field on a mismatch. A mismatch SHALL be reported and discussed, never fixed by editing the key silently or by shaping a rule (`no-rules-tuned-to-answer-keys`).
6. THE fixture consistency test (no engine) SHALL check the route shape and the derivations listed in `haunted-houses.md`, "Decoy suggestions per house".

### Requirement 10: Analyst view
**User Story:** As an analyst, I want to review, check and approve a decoy as I do a fix.

#### Acceptance Criteria
1. THE residual step panel and the Fix tab SHALL show suggested decoys in a "Decoys" group, never inside "Fix all": kind, holder, the tempting name, per path `First seen at step N of M` and `Alarm at step N of M` before and after (with `gain`), `Alarm wired` or `Nobody is subscribed yet`, the caveats of `decoys.md`, the Terraform diff or snippet and the download.
2. Check and Approve SHALL work through the existing flow (validation, `planDigest`, stale check). A rejected suggestion SHALL show no Check or Approve and SHALL say why. Parameter inputs (`name`, `namePrefix`, `alertEmail`, and `accountId`, `region`, log bucket when needed) SHALL show suggestions as editable prefill as for fixes.
3. AN approved decoy SHALL appear in the patched scan: a decoys panel row with `detectedAtStep` and `firstAlertedStep`, and the graph view SHALL mark decoy nodes with a distinct shape and a text label ("decoy"), never colour alone. New tokens (if any) SHALL be added to `game-design.md` first and consumed through `tokens.ts`, with the contrast test extended.
4. THE path list and edge detail SHALL show `firstAlertedStep` as "alarm at step N" or "may alert at step N" next to "first seen at step N".
5. THE UI SHALL compute no detection result, placement or holder itself; it maps engine fields to text and styles. A test SHALL fail if analyst code contains a mapping from edge kind to log source, a decoy name list, or a Halloween word in identifiers (the existing wording test applies).
6. PLAN-derived strings SHALL be rendered as text only, and the UI SHALL NOT claim the attacker would be stopped.
7. OTHER panels, their props contracts and their placeholders SHALL stay unless this requirement names them.

### Requirement 11: Maze
**User Story:** As a player, I want to see the trap light up when the ghost walks into it.

#### Acceptance Criteria
1. AN approved decoy SHALL appear as a jack-o'-lantern prop in the HOLDER's room (no new room, no change to layout, par, score, reveal, blast radius or choke point behaviour). The approved state SHALL be the same state the fixes use (the patched scan result). The theme name SHALL exist only in `packages/theme/src/theme.ts` (re-exported by `apps/web/src/game/theme.ts`); the Model uses `decoy`.
2. "WATCH THE GHOST" SHALL light the lantern when the replayed route reaches the holder's room, and the HUD SHALL show `Attacker detected at step N` (N = `detectedAtStep`) and `Alarm at step N` (`firstAlertedStep`), with one extra replay beat for the touch. An unlit lantern SHALL say `Waiting`; a decoy with `detectedAtStep` `null` SHALL show `No log can see this lantern` and never light.
3. THE Model SHALL read the holder, both metrics and the route from `scan().decoys`; no security or logging logic SHALL be added to game code. Timing, glow and sprite values SHALL be added to the "Maze game values" table of `game-design.md` first and live only in `apps/web/src/game/model/constants.ts`.
4. THE lantern state SHALL be exposed to screen readers as text and respect reduced-motion (the lit state is a text and shape change, not only an animation).
5. A game model unit test SHALL assert that lanterns come only from engine decoys, that no decoy changes score, par or reveal, and a theme test SHALL assert the name mapping and that no Halloween word appears in engine code.

### Requirement 12: CLI (optional)
**User Story:** As a CI user, I want `haunted scan` to list decoy suggestions for the residual steps.

#### Acceptance Criteria
1. (*) `haunted scan` SHALL print a "Decoy suggestions" section for residual steps (kind, holder, `first seen at step N`, `alarm at step N`, status), and SHALL include `decoySuggestions` in `--format json`.
2. (*) THE section SHALL never change the exit code, `--fail-on`, SARIF results or the sticky PR comment, and SHALL be skipped with `--no-decoys`.
3. (*) THE engine SHALL be imported only through `@hauntedcloud/engine` and the CLI SHALL read no logging resource itself.

### Requirement 13: Playwright tests
**User Story:** As a maintainer, I want an end-to-end check of the signature moment.

#### Acceptance Criteria
1. A Playwright test SHALL load the Possessed Lab, open the residual lb to ecs step, and check that the decoy suggestion shows the ECS task role as holder, `First seen at step 4` and `Alarm at step 4` after, and the before values `Not seen in the logs we can confirm` and `No alarm` (values computed in the test through the engine, never typed).
2. THE test SHALL Check and Approve the decoy through the existing flow, confirm the attack paths and the fix set are unchanged, and confirm the decoys panel shows the approved decoy.
3. THE test SHALL open the maze, press "Watch the ghost", and check through the e2e hook (`window.__hcMaze`, e2e build only) that the lantern is lit when the ghost reaches the task role's room and the HUD shows `Attacker detected at step 4` and `Alarm at step 4`.
4. THE tests SHALL use the e2e hook pattern already in use and SHALL NOT depend on the network.

### Requirement 14: Unit tests
**User Story:** As a maintainer, I want each generator and rule tested on small plans.

#### Acceptance Criteria
0. A REQUIRED test SHALL assert that a plan whose only trail records write management events only (`event_selector` with `read_write_type = "WriteOnly"`, management events included) makes the `decoy-secret` proposal `rejected` with `unlogged-trap` (the touch step is not `true`, because `GetSecretValue` is a read event), that no trail edit is proposed, and that the same plan with `read_write_type = "All"` gives a `ready` proposal. Companion cases: `ReadOnly` gives `ready`; a disabled trail, an organization trail and a single-region trail in another region are `rejected`.
1. THERE SHALL be one test file per generator of the required path under `packages/engine/test/decoys/` covering: the ready proposal (exact ops, labels, tags, no literal secret), the holder policy (decoy only, `already-readable`), parameter validation and suggestion derivation (the lab name `lab/prod/db-admin-backup`), `name-collision`, `needs-parameters` (including account and region), diff and snippet output, determinism, and no mutation of the input.
2. THERE SHALL be tests for: decoy recognition (tag plus shape, `decoy-shape-mismatch`, sensitivity exemption, `decoy-recognised`); the quiet data source (no warning, sentinel `ref`, no secret-leak finding); `(*)` the Scoped Selector for each trail state (advanced, none, classic, disabled, region mismatch, organization, no trail), including the test that no selector covers a non-decoy resource, a same-prefix neighbour or any write; the alert route and `alertWired` (wired, unwired, wrong event name, wrong state, wrong topic, Unknown pattern, provider too old); the trap rule per log source; placement (earliest holder, `no-holder`, admin-equivalent holder, choke selection); both metrics and `gain` for every listed path through the holder; the residual `decoy` mitigation text.
3. A wording test SHALL fail if a Halloween name appears in engine code, analyst code or this feature's tests outside the theme.
4. `(*)` Tests for `decoy-access-key` (always rejected until a row is verified).

### Requirement 15: Documentation, steering and safety
**User Story:** As a judge or contributor, I want the rules and the evidence written down.

#### Acceptance Criteria
1. THE steering SHALL be updated BEFORE the design: `decoys.md` (created and revised), `graph-model.md`, `remediation.md`, `detection-coverage.md`, `iac-parsing.md` and `haunted-houses.md` (all done on 2026-11-20). `expected.schema.json` and `game-design.md` change in the first task of their phases, before the key and before the maze code.
2. `docs/LANTERN_TRAPS.md` SHALL describe the decoys, the trap rule, the scoped logging, the alert wiring, the two metrics, placement, the possessed-lab example with before and after, and what a decoy does not do. `docs/KIRO_USAGE.md` SHALL record the AWS documentation verification (dates and pages) and `docs/SPEC_PROMPTS.md` the spec prompt.
3. NO real secret SHALL appear anywhere; fixture names are obviously fake; every generated value is a Terraform expression evaluated at apply time (state then holds the value; the docs SHALL say so and that the tool never uses it).
4. `safety.md` SHALL hold: read-only, nothing applied to an account, fixtures never applied, the decoy grants no access to any real resource, LLM output never decides `logged`, an alarm, a placement or a verdict, and the narrator MAY only explain a result.

## Decisions (confirmed in review, 2026-11-20)
1. Automatic suggestions only for residual steps of a fix-all; choke points on request (this is why manor and asylum have none).
2. A decoy is a flagged node, excluded from every real metric and listed separately; recognition needs the tag AND the shape, so a tag never hides a real resource.
3. The decoy route is each listed path cut at the holder plus the decoy step. For the possessed lab the earliest holder is the ECS task role, so the decoy is touched at step 4 ("step 2" was an illustration).
4. `decoy-bucket` is optional `(*)`; when built it records its decoy bucket only, through a Scoped Selector (advanced where the trail allows it; classic on a classic trail because AWS forbids mixing); never trail-wide data events. The required path is the secret decoy end to end, and it never edits an existing trail.
5. Two metrics: `firstLoggedStep` (recorded) and `firstAlertedStep` (alerted), separate and never mixed.
6. `decoy-access-key` is optional `(*)` and rejected until a mapping row is verified.
7. The secret value is the `aws_secretsmanager_random_password` data source, ignored silently by the parser.
8. Verification result (2026-11-20, `decoys.md`): the secret and bucket decoys are verifiable and accepted; the access key and the listing of a standard bucket are not, and are stated as such.
9. `decoyCount` is a new optional field; the maze reads the same approved state as fixes.

## Points for the design to settle (not blocking requirements)
- Exact loader change for the sentinel `ref` and the shape check inputs.
- The module layout for the alert route facts and `alertWired`, and its cost inside the performance budget.
- How `scan()` runs the decoy analysis and the `alert` / `firstAlertedStep` computation without changing any existing field.
- The renderer work for the trail `insert-block` of advanced selectors and `field_selector` sub-blocks.
- The maze beat and prop values.
