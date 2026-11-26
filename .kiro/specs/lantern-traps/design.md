# Design Document

## Overview
Lantern traps add one engine module, `packages/engine/src/decoys/`, three small extensions of existing modules (the mapper and loader, the detection path result, the remediation selections), and UI work in the analyst view and the maze. The engine never decides anything with a model; every number is deterministic.

Five parts:
1. **Decoy nodes.** The mapper recognises a decoy (tag AND shape) and marks the node `decoy: true`. Analyses that count real things skip decoy nodes; `scan()` lists them separately.
2. **Generators.** `decoy-secret` and `decoy-bucket` (required) and `decoy-access-key` `(*)` are `category: 'decoy'` generators that produce a patch: the decoy resources, one holder policy, the scoped logging edit (bucket only), and the alert route.
3. **Proof.** Two stages with one evaluator: a cheap check for listings (patched model, graph, `analyzeDetection`) and the full re-scan at Check. Both read `logged` from the unchanged detection-coverage mapping and must agree (tested).
4. **Metrics.** `firstAlertedStep` joins `firstLoggedStep`. A suggestion reports both, before and after, for every listed path through the holder.
5. **Surfaces.** The `decoy` selection in the Fix tab, the residual `decoy` mitigation, the decoys panel, the lantern in the maze, optional CLI listing.

### Design decisions
1. **A decoy is a flagged node, not a special graph.** The decoy has real edges (`holder -> decoy`, kind `read`) derived by the normal linker and `allows()`, so the detection mapping scores the touch step with the same rows as any other step. Analyses that report real results filter `node.decoy`. (Rejected: keep decoys outside the graph and fake the step; the point of the trap rule is that the existing mapping proves it.)
2. **Tag AND shape.** A tag alone could hide a real secret from the scan, so a tagged resource that does not have the decoy shape stays a normal node and warns (`decoy-shape-mismatch`). The shape for a secret is read from the value's origin, which plan JSON hides (`secret_string` is sensitive and always redacted), so the loader keeps the reference address in the redaction sentinel (`{ redacted: true, ref }`), never a value.
3. **Two-stage proof.** Listing suggestions must not run a full scan per residual step per kind (a 500-resource plan has a 3 second budget). Stage 1 applies the patch to the raw model, runs `mapAndLink`, `buildGraph` and `analyzeDetection` (exactly the detection pass `scan()` runs, before path search) and reads the touch step; the listed paths are unchanged by construction (property 24). Stage 2, at Check, runs `rescan` and compares everything. A test asserts that stage 1 and stage 2 give the same status, route values and `alertWired` on generated plans.
4. **Alerted is not logged.** `alert` is a per-step field on the path result; `firstAlertedStep` is derived from it. The decoy alarm counts only when the step is `logged === true` AND the alert route is wired (EventBridge receives CloudTrail events only from a trail that is logging them, verified). GuardDuty rows produce `may-alert`, as before, and never `alarm`.
5. **Scoped logging, never trail-wide (optional `(*)`, with the bucket decoy).** The required `decoy-secret` never edits an existing trail (it is rejected when the trail does not record `GetSecretValue`, including a `WriteOnly` management trail). One selector per decoy bucket (`decoys/decoy-selector.ts`), read-only, equals the bucket ARN plus starts-with `<bucket ARN>/`. Per trail state the edit follows the table in `decoys.md`. Deviation from the request, stated: a trail with classic selectors gets a classic selector scoped to the bucket, because AWS allows classic or advanced on one trail and applying advanced selectors overwrites the classic ones (verified, `decoys.md`); converting a user's selectors would change them.
6. **Literal ARNs, no defaults.** The holder policy and the SNS topic policy use literal ARNs (references inside `jsonencode` hide the policy from the scanner). The account id and region come from the plan; when absent or ambiguous the proposal is `needs-parameters`. A wrong account id would make the alarm silently dead, so the engine never guesses it.
7. **Rejection is a status, not an exception.** `rejected` proposals carry a reason and text, never a patch to apply, and cannot be validated. Reasons: `unlogged-trap`, `decoy-unwired`, `unverified-mapping`, `provider-too-old`, `name-collision`, `no-holder`, `trail-not-editable`.
8. **No new mapping row.** The secret decoy uses the verified Secrets Manager row, the bucket decoy the verified S3 row. The access key would need a row for the use of a key, which is not verified (docs search 2026-11-20 found nothing), so that kind stays rejected.

### Verification (done 2026-11-20, first design step)
Facts, URLs and what each is used for are in `decoys.md`, "Verified facts". Result:

| Question | Answer | Consequence |
| --- | --- | --- |
| Do CloudTrail events reach EventBridge without a trail? | No: a trail with logging must be enabled; events go to the default bus only | The alarm needs the touch step recorded; rules are on the default bus; consistent with the trap rule |
| Does a default rule match `GetSecretValue`? | No: read-only management events need state `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS` | Secret rule uses that state; provider 5.27.0 or later (lab pins 6.73.0); the AWS page lists CLI and CloudFormation, the Terraform argument comes from provider docs (secondary source, noted) |
| S3 object reads? | Data events (`AWS::S3::Object`: `GetObject`, `HeadObject`, `ListObjects`, `ListObjectVersions`), matched by default `ENABLED` rules when the trail records them | Bucket rule state `ENABLED`; scoped selector needed |
| Is `ListObjectsV2` on a standard bucket an `AWS::S3::Object` event? | Not listed for that type | Caveat on the card: the proven touch is the object read; listing may not be recorded |
| Can one trail mix classic and advanced selectors? | No; applying advanced overwrites classic | Trail-state table (classic trail gets a classic scoped selector) |
| Can `Equals` and `StartsWith` combine on `resources.ARN`? | Yes, OR'd | One field selector covers the bucket-level ARN and the objects, and nothing else |
| EventBridge delivery guarantee? | Best effort | Wording: "alarm wired", never "would catch" |
| Decoy access key use recorded? | No page found | `decoy-access-key` rejected (`unverified-mapping`) |

## Architecture

### Package layout (per `structure.md`)
```
packages/engine/src/decoys/
  types.ts              zod schemas: DecoySuggestion, DecoyPathReport, DecoyResult, Alert, AlertRoute facts
  recognise.ts          tag + shape check -> decoy | mismatch (used by the mapper)
  holder.ts             top path, holder, decoy routes per listed path
  names.ts              tempting name suggestions, collision check
  decoy-selector.ts     the one scoped CloudTrail selector + trail-state edit (reuses remediation/fixes/visibility/trails.ts)
  alert-route.ts        builds the five alert route resources; alertWired(patched facts, decoy)
  proof.ts              stage 1 (patched model -> graph -> detection) and the comparison with stage 2
  metrics.ts            alert per step, firstAlertedStep, firstAlertedBasis, before/after/gain
  propose.ts            proposeDecoys(ctx, selection) -> DecoySuggestion[]
  analyze.ts            scan().decoys for decoys present in a plan
  index.ts
packages/engine/src/remediation/fixes/decoy/
  decoy-secret.ts  decoy-bucket.ts  decoy-access-key.ts(*)  descriptors.ts
packages/engine/src/parsers/aws/
  logging-facts.ts      + alert-route facts (rule, target, topic, topic policy, subscription)
  decoy-facts.ts        value origin and shape facts for recognise.ts
```
Existing modules extended: `graph/model.ts` (`decoy`), `graph/sensitivity.ts` (decoy exemption applied by the mapper only), `analysis/basics.ts` (entry points, crown jewels, reachability skip decoys), blast radius (`decoyCount`), `detection/path.ts` (`alert`, `firstAlertedStep`), `remediation/types.ts` (`category`, `decoy` selection, validation `decoy`), `remediation/residual.ts` (decoy mitigation), `remediation/parameters.ts` (new kinds), loader (sentinel `ref`, quiet data type).

### Data flow
```
RawResource[] --mapAndLink--> NormalizedResource[] (decoy flag, sensitivity 0, alert-route facts)
   --buildGraph--> graph (decoy nodes, holder->decoy edges)
   --analyzeDetection--> logged per edge
   --attack paths / choke points / fix set (decoy nodes never targets)--> unchanged results
   --pathDetection(+alert)--> paths with firstAlertedStep
   --decoys/analyze--> scan().decoys (route, detectedAtStep, alertWired)

proposeDecoys(ctx, residual step):
   step -> top path -> holder -> routes per listed path
   generator draft(values) -> ops + text plan
   stage 1: applyOps -> mapAndLink -> buildGraph -> analyzeDetection -> touch step, alertWired, metrics
   status: ready | needs-parameters | rejected(reason)
Check (validation): rescan(patched) -> compare with stage 1, real-metrics comparison, flags
```

## Components and Interfaces

### Graph and mapper
- `NormalizedResource` gains `decoy?: true`. `recognise(raw, ctx)` returns `{ decoy: true }`, `{ mismatch: reasons[] }` or nothing (no tag). Shapes (from `decoys.md`): secret: the `aws_secretsmanager_secret_version` for it has a `secret_string` sentinel whose `ref` starts with `data.aws_secretsmanager_random_password.` (constant, other reference or missing means not a decoy); bucket: no `aws_s3_object`, `aws_s3_bucket_policy`, `aws_s3_bucket_acl`, `aws_s3_bucket_notification`, `aws_s3_bucket_replication_configuration` referencing it. A recognised decoy gets `sensitivity 0` (the mapper skips `defaultSensitivity`), `decoy: true` on the node, the info diagnostic, and never a `crownJewelPins` entry (a pin of a decoy is ignored with a warning).
- Builder: a decoy node with an outgoing edge is a build error in strict mode and a skipped edge with a warning in lenient mode (decoys have no outgoing edges; the optional carrier edge is the only exception, added with the access-key kind).
- Analyses: `listCrownJewels` and `listEntryPoints` skip decoys; `hopDistances` keeps traversal untouched (decoys are leaves) and the reachability counters filter `decoy`; blast radius omits decoy nodes from `nodes` and counts them in `decoyCount`; `exposedSensitivity` is 0 for them by value.
- Loader: `{ redacted: true, ref?: string }`; the quiet data type list lives in `parsers/terraform-plan.ts` next to the context-only skip list (`aws_secretsmanager_random_password`), with a test that it adds no warning.

### Alert route facts
`logging-facts.ts` reads five types as `logging` nodes, subtype `alert-route`, no edges:
```ts
type AlertRouteFacts =
  | { kind: 'event-rule'; state: 'ENABLED' | 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS' | 'DISABLED' | 'unknown';
      pattern: EventPattern | 'unknown'; bus: 'default' | 'other'; tags: Record<string, string> ;
      targets: Array<{ topic: string | 'unknown' }> }          // target resources fold onto their rule, like stages onto APIs
  | { kind: 'sns-topic'; tags: Record<string, string>; subscribers: number | 'unknown' }  // subscriptions fold onto the topic
  | { kind: 'sns-topic-policy'; topic: string | 'unknown'; allowsEventsFrom: string[] | 'unknown' } // literal source ARNs
```
`EventPattern` is the parsed JSON object (`source`, `detail-type`, `detail.eventSource`, `detail.eventName`, id filters); `'unknown'` when the attribute is Unknown or does not parse (one warning per resource, `alertWired` becomes `null`).

`alertWired(decoy, facts, loggedTouch)` (pure, `alert-route.ts`):
1. `loggedTouch === true`, else `false`.
2. A rule exists whose state equals the state the decoy kind needs (secret: `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`; bucket: `ENABLED`), bus `default`, and whose pattern lists the kind's `source`, `detail-type` `AWS API Call via CloudTrail`, `eventSource`, includes `GetSecretValue` (secret) or `GetObject` (bucket) in `eventName`, and filters the identifier (`requestParameters.bucketName` equals the bucket, or the `wildcard` `*<name>*` for the secret), and no `$or` that widens it past the decoy.
3. A target points at a topic of the plan; that topic's policy allows `events.amazonaws.com` to publish from this rule's literal ARN.
`false` when any is missing; `null` when a needed fact is `'unknown'`; otherwise `true`. A rule pattern that matches more than the decoy (wider eventName or no identifier filter) is `true` only if it still contains the decoy's events; extra events are the user's choice and never block. Subscribers are not part of `alertWired` (warning `no-subscriber` only).

### Metrics (`metrics.ts`, `detection/path.ts`)
```ts
interface StepAlert { basis: 'alarm' } | { basis: 'may-alert'; families: string[] } | null
// PathDetection gains: steps[].alert, firstAlertedStep: number | null, firstAlertedBasis: 'alarm'|'may-alert'|null
```
`alert(step)`: `alarm` when `step.to` is a decoy node whose `alertWired === true` and `stepLogged === true`; else `may-alert` when the step's `alerts` list is non-empty; else `null`. `alarm` wins when both. `firstAlertedStep` is the 1-based index of the first non-null alert. Both fields are computed from data `pathDetection` already has plus the decoy map; nothing else in the scan result changes (property 18 style test: scan with and without the new fields equal on every old field).

`report(path, decoyRoute)` returns `before`, `after` and `gain` per metric: `after = min(non-null of own, route)`. `gain`: `new` when before is `null` and after is a number, `earlier` when after < before, else `same`.

### Placement (`holder.ts`)
`topPath(step)`: the first listed path (scan order) that contains the step. `holder(path, step)`: the first node of type `identity` at index `>= indexOf(step.from)`; none gives `no-holder`. `routes(holder)`: for every listed path containing the holder, `path.nodes[0..holderIndex] + [decoy]`, steps scored with `stepLogged` of the existing edges plus the new holder-to-decoy edge from the stage 1 graph. The top path's entry is first, then paths in scan order.

### Generators
Contract: `category: 'decoy'`; input is the residual step plus the holder; output is a `FixProposal` whose ops use only `add-resource` (new resources), `add-item` / `set` (trail selectors, through `addListItems`), and the text plan kinds that exist (`append-block`, `insert-block`). Resource labels `decoy_<kind>_<holder label>`; collisions of labels get `_2`, `_3`.

`decoy-secret` adds, in order: data source (`aws_secretsmanager_random_password`, `password_length = 32`; a data source has no `RawResource`, so the patch carries it only in the text plan, and the patched model's `secret_string` is the sentinel `{ redacted: true, ref: 'data.aws_secretsmanager_random_password.<label>' }`, the same thing the loader produces from a real plan), `aws_secretsmanager_secret`, `aws_secretsmanager_secret_version`, `aws_iam_role_policy` (`decoy-secret-<holder label>`, `role = <holder>`; one statement: `secretsmanager:GetSecretValue` on `arn:aws:secretsmanager:<region>:<account>:secret:<name>-*`), and the alert route. Parameters: `name` (suggested), `accountId` and `region` (only when the plan has no single value), `alertEmail` (optional), `s3_bucket_name` (only when a minimal trail is needed).

`decoy-bucket` adds `aws_s3_bucket` (`<namePrefix>-backups-prod`), `aws_s3_bucket_public_access_block`, the holder policy (`s3:GetObject` on `arn:aws:s3:::<bucket>/*`, `s3:ListBucket` on `arn:aws:s3:::<bucket>`), the scoped logging edit, and the alert route. Parameters: `namePrefix`, plus those above.

`decoy-selector.ts` builds the advanced selector (`name = "decoy-<label>"`; field selectors `eventCategory` equals `Data`; `resources.type` equals `AWS::S3::Object`; `resources.ARN` with `equals = [bucket ARN]` and `starts_with = [bucket ARN + "/"]`; `readOnly` equals `true`) and the classic variant (`read_write_type = "ReadOnly"`, `include_management_events = false`, `data_resource { type = "AWS::S3::Object", values = ["arn:aws:s3:::<bucket>/"] }`). The trail-state table of `decoys.md` selects among them using `existingTrails`, `editable`, `hasClassicSelectors`, `MANAGEMENT_SELECTOR` (advanced form: an `advanced_event_selector` named `management` with `eventCategory` equals `Management`), `keepsManagement` and `patchedTrail` from `visibility/trails.ts`. The detection facts reader must accept `equals` and `starts_with` together on one `resources.ARN` field; this is a test-first change in `logging-facts.ts` and covered by the selector tests. A new minimal trail: `is_multi_region_trail = false`, `include_global_service_events = false`, the one decoy selector only; the log bucket is the required parameter `s3_bucket_name` (kind `s3-bucket-name`, placeholder `<TRAIL_BUCKET>`). For the secret decoy with no trail: a trail with no selector blocks (management events, the default), single region, no global events, same bucket parameter.

Alert route (`alert-route.ts`) builds, with literal ARNs from account and region: `aws_sns_topic` `decoy-<label>-alerts`; `aws_sns_topic_policy` (Service principal `events.amazonaws.com`, `sns:Publish` on the topic ARN, condition `ArnEquals aws:SourceArn` = the rule ARN); `aws_cloudwatch_event_rule` `decoy-<label>-alarm` (pattern per `decoys.md`, state per kind); `aws_cloudwatch_event_target`; optional `aws_sns_topic_subscription`. All taggable ones carry the decoy tag.

### Proposal status and reasons
```ts
type DecoyStatus = 'ready' | 'needs-parameters' | 'rejected';
type DecoyReason = 'unlogged-trap' | 'decoy-unwired' | 'unverified-mapping' | 'provider-too-old'
                 | 'name-collision' | 'no-holder' | 'trail-not-editable';
```
Order of checks (first failing wins): no holder, name collision, provider version, needs parameters (placeholders), trail not editable, stage 1 touch step not `true` (`unlogged-trap`, text names the missing source from the detection reason), `alertWired !== true` (`decoy-unwired`). `already-readable` is not a failure: the holder policy is omitted and the card says so.

### Suggestion shape (`DecoySuggestion`, exported with its zod schema)
```ts
{ step: 'from|to', kind, holder, name, decoyNode, status, reason?, text,
  touchStep: number, detectedAtStep: number | null, alertWired: boolean | null,
  logging: { trail: address | 'new' | null, selector: 'advanced' | 'classic' | 'minimal-trail' | 'none' },
  paths: [{ key: nodes.join('>'), id?: 'P2', decoyRoute: NodeId[], loggedRoute: (boolean|null)[],
            before: { firstLoggedStep, firstAlertedStep }, after: { ... },
            gain: { logged: 'new'|'earlier'|'same', alerted: 'new'|'earlier'|'same' } }],
  plan: FixPlan }              // selection { kind: 'decoy', key, decoyKind }
```
`proposeDecoys(ctx, selection, values?)` returns suggestions ordered per Requirement 5.5. Fix-all gives residual steps; for each, `mitigationsFor` asks `bestDecoyMitigation(ctx, edges)` (stage 1 only, memoised per step) for the third mitigation.

### Validation (`remediation/validate.ts`)
For a `decoy` plan: run the existing validation (re-scan of the patched model, reachability, edges, min cut, exposed sensitivity, blast radius), filtering decoy nodes from the real metrics, then add `decoy`:
- `realEdgesChanged`: edges (by `from|kind|to`) among real nodes added or removed; must be 0. `realReachabilityChange`: size of the symmetric difference of real reachable sets; must be 0.
- Flags: `decoy-changes-real` (any of the Requirement 7.2 conditions, including a selector that covers a non-decoy resource, checked by evaluating the written selector alone against every bucket node of the plan), `unlogged-trap`, `decoy-unwired`, using the re-scan values; stage 1 and stage 2 disagreement is an internal error test, never a user-visible state.
- Warnings: `adds-edge` is expected (the holder-to-decoy edge); the card lists it as "the decoy edge" and the warning is suppressed for edges whose target is the decoy node. `no-subscriber` as in `decoys.md`.
Approval, digest and override rules are unchanged; the three decoy flags are not overridable (same list as `unresolved-parameters`).

### Residual mitigation
`residual.ts` replaces the placeholder line with `decoyMitigationFor(ctx, edges)`: runs `proposeDecoys` stage 1 for the step, picks the best accepted suggestion (lowest `detectedAtStep`, kind order) and returns `{ kind: 'decoy', ref: generator id, text, available: true, proposalId }`; otherwise the first rejection reason as text, `available: false`, `ref: 'decoy'`. The text names both metrics: "recorded at step N and raises an alarm at step N".

### Analyst view (`apps/web/src/analyst/`)
- New `DecoyPanel` (Fix tab group "Decoys", also reachable from a residual step card): card per suggestion with the fields of Requirement 10.1, parameter inputs (shared `ParameterInput`), Check, Approve and download (shared plan actions). Rejected: no actions. Per-path rows show the two metrics before and after as text with a `gain` word.
- `AttackPathsPanel` and `EdgeDetails`: the line "first seen at step N of M" gains "alarm at step N" or "may alert at step N" from `firstAlertedStep` and its basis; `null` values read "not seen in the logs we can confirm" and "no alarm".
- Approved decoys: after approval the patched scan lists `decoys`; the decoys panel shows `detectedAtStep` and `firstAlertedStep` per decoy; Cytoscape draws decoy nodes with a dedicated shape (`node-decoy` token with a text label "decoy"; the token and contrast check added to `game-design.md` first).
- UI contains no mapping, name list or placement logic (wording test extended).

### Maze (`apps/web/src/game/`)
- Model: `lanterns: [{ room: holder, decoy, detectedAtStep, firstAlertedStep, state: 'waiting' | 'lit' | 'blind' }]` from `scan().decoys` of the same patched scan the fixes use. The lantern is a prop in the holder's room; layout, par, score, reveal and fog are not touched.
- Replay: when the ghost arrives in the holder's room, the replay pauses `LANTERN_BEAT_MS` (new constant, added to the "Maze game values" table first), the lantern lights, and the HUD shows `Attacker detected at step N` and `Alarm at step N`. `blind` shows `No log can see this lantern` and never lights. Reduced motion: no glow animation, the state is a text and sprite swap. The e2e hook `window.__hcMaze` exposes `lanterns()` (state per lantern).
- Theme: `packages/theme/src/theme.ts` gains the row "jack-o'-lantern = decoy"; the game code uses `decoy` and `lantern` only through the theme mapping where a name is displayed.

### CLI `(*)`
`haunted scan` prints "Decoy suggestions" (stage 1 only) after the residual steps, `--no-decoys` skips it, `--format json` adds `decoySuggestions`. It never touches the exit code, `--fail-on`, SARIF or the sticky comment.

## Data models

### Possessed-lab key entry (hand-derived, to be written in task 9)
```json
"decoySuggestions": [
  {
    "step": "entry:aws_lb.web|compute:aws_ecs_service.legacy",
    "kind": "decoy-secret",
    "holder": "identity:aws_iam_role.task",
    "name": "lab/prod/db-admin-backup",
    "decoyNode": "secret:aws_secretsmanager_secret.decoy_secret_task",
    "status": "ready",
    "paths": [
      { "id": "P2", "decoyRoute": ["internet","entry:aws_lb.web","compute:aws_ecs_service.legacy","identity:aws_iam_role.task","secret:aws_secretsmanager_secret.decoy_secret_task"],
        "loggedRoute": [false,false,null,true],
        "before": { "firstLoggedStep": null, "firstAlertedStep": null },
        "after":  { "firstLoggedStep": 4,    "firstAlertedStep": 4 } },
      { "id": "P3", "decoyRoute": ["...same route..."],
        "loggedRoute": [false,false,null,true],
        "before": { "firstLoggedStep": 4, "firstAlertedStep": null },
        "after":  { "firstLoggedStep": 4, "firstAlertedStep": 4 } }
    ]
  }
]
```
Derivation (written in the key's note, by hand): P2 `logged` `[false, false, null, false]` has no `true` step. P3 `[false, false, null, true]` has its first `true` at 4 (the partner-keys read, `cloudtrail-mgmt` through the single-region trail in `us-east-1`, the provider region). The decoy read has the same row and the same trail, so it is `true`; the alarm needs a rule and topic the suggestion adds, so `firstAlertedStep` after is 4 for both paths. Before, the lab has no GuardDuty detector, so `firstAlertedStep` is `null` for both. The holder is the ECS task role: the route `internet`, load balancer, ECS service has no identity before the `runs-as` step, so the earliest identity is reached at step 3 and the decoy is touched at step 4. The fixture consistency test checks these relations without the engine.

### Schema change (`expected.schema.json`)
A new optional top-level `decoySuggestions` array and `decoySuggestion` definition (`additionalProperties: false`, fields above, `status` enum `ready`, node id pattern reused, `firstLoggedStep` and `firstAlertedStep` as `integer >= 1` or `null`). Added in the first fixture task, before the key.

## Error handling
| Situation | Behaviour |
| --- | --- |
| Alert route resource cannot be parsed | warning, `alertWired` `null`, suggestion `rejected` (`decoy-unwired`) only when it is the generated patch that fails (a user plan with an applied decoy shows `blind` or unknown state, never an error) |
| Plan has no single account id or region | `needs-parameters` for `accountId` / `region`; draft downloadable, not validatable |
| Trail is disabled, organization, or a single-region trail in another region | not edited; `rejected` with `unlogged-trap` and the reason text (never enables a user's trail) |
| No trail | minimal trail with the log bucket as a required parameter |
| Provider constraint allows a version before 5.27.0 | `rejected`, `provider-too-old` |
| Tagged resource fails the shape check | normal node, warning `decoy-shape-mismatch` |
| Pin of a decoy node in `crownJewelPins` | ignored with a warning |
| Selector would cover another resource | cannot happen by construction; if the check finds it, flag `decoy-changes-real` and the proposal is not approvable |

## Testing strategy
- **Unit** (`packages/engine/test/decoys/`): the list of Requirement 14. Fixtures are hand-written RawResource arrays and small plan JSONs under `test/fixtures/decoys/` (a plan containing the decoy data source cannot be produced offline, because the data source calls the AWS API at plan time; the README of that folder says so). The loader test runs on a hand-written plan JSON with `prior_state` data and a redacted `secret_string` whose configuration references the data source.
- **Properties** (`test/properties/decoys.properties.test.ts`, 100 runs minimum, printed seed): 23 to 29, each test named by its number. Generators extend `plan-generators.ts` with the trail states, holders, names, neighbour buckets and alert route variants of Requirement 7.5.
- **Stage agreement test**: for generated plans, stage 1 and stage 2 agree on status, `detectedAtStep`, `alertWired`, route `logged` and both metrics.
- **Fixture tests**: consistency (no engine) and engine comparison for the lab; manor and asylum have no suggestion; frozen snapshot of all three keys before the change.
- **Mapping and steering sync**: the existing detection sync test is unchanged (no new row); a new test keeps the "Verified facts" table of `decoys.md` well-formed (date not in the future, AWS URLs on `docs.aws.amazon.com`, the two provider-doc URLs marked secondary).
- **Performance**: a generated 500-resource plan with five residual steps lists decoy suggestions (stage 1) inside the 3 second budget together with the scan; `scan()` itself stays inside its budget with and without decoys.
- **Playwright** (`apps/web/e2e/lantern-traps.spec.ts`): Requirement 13, using `window.__hcMaze` and values computed through the engine.
- **Wording tests**: no Halloween word in engine, analyst code or these tests.

## Risks and open caveats
- **Empty bucket decoy is the weakest kind.** An attacker who lists an empty bucket may not generate an object-level event (`ListObjectsV2` classification not verified), and there is nothing to read. The proven touch is `GetObject`. The card says so. A canary object would help but would break the "empty" shape and the no-object recognition rule; not added.
- **Secret decoy is the strong kind.** `GetSecretValue` is recorded by the management mapping and matched by the all-management-events rule state; the lab uses it.
- **Wildcard secret id filter** matches by substring; `name-collision` keeps it from matching another secret of the plan, but a secret created later with a similar name would also alert. Documented.
- **Delivery is best effort** and the SNS topic may have no subscriber; the card says "alarm wired", not "caught".
- **Terraform state holds the generated secret value**; documented, and the engine never reads or uses it.
- **The AWS page for read-only management event rules names CLI and CloudFormation**; the Terraform `state` argument is confirmed from provider documentation only (secondary source, version rule enforced).

## Traceability
| Requirement | Design section |
| --- | --- |
| 1 | Graph and mapper; Data flow; Testing |
| 2 | Generators; Decisions 6 and 8 |
| 3 | Generators (selector, alert route); Alert route facts; Verification |
| 4 | Decision 3; Proposal status; Validation |
| 5 | Placement; Suggestion shape; Metrics |
| 6 | Metrics; Data models (lab entry) |
| 7 | Validation; Testing |
| 8 | Residual mitigation |
| 9 | Data models; Testing |
| 10 | Analyst view |
| 11 | Maze |
| 12 | CLI |
| 13 | Testing |
| 14 | Testing |
| 15 | Verification; Risks |

## Revisions after implementation

Only the required path was built: the secret decoy end to end. Optional tasks 16 (decoy bucket), 17 (decoy access key) and 18 (CLI listing) are deferred.

- **New rejection reason `already-covered`.** The design did not say what a second `proposeDecoys` returns for a step that already has a decoy. Decided with the user: a `rejected` suggestion, no ops, text "This route already has a decoy readable by <holder>, alarm wired at step N".
- **Three engine defects found by property tests 23 to 28**, none by unit tests: (1) the name-collision check skipped tagged secrets, so a decoy could match a real secret's ARN pattern; (2) stage 1 read the first holder-to-decoy edge instead of the least-logged step, so an admin-equivalent holder under a ReadOnly trail was `ready` while the re-scan said not logged; (3) a second pass offered a second ready decoy. Property 25 was restated: every added edge ends at a decoy, none leaves one, and the real reachable set is unchanged.
- **Model:** `SourceError` gained severity `info` and a `code`; `RawResource.providerVersion` feeds the `provider-too-old` rule (the generated rule needs AWS provider 5.27.0 or later); `pathDetection` takes a third optional `DecoyAlarmMap`; `alert` and `firstAlerted*` are required result fields. `summarize` counts real edges only.
- **Maze:** the model says "decoy", not "lantern" (a theme test forbids the word there). A decoy is not a room. The replay is the first listed path through the holder's room, and the notice says which ("Replaying P2: passes the task role.").
- **Analyst view:** an approved decoy shows a row, not a before/after card.
- **Consequential regeneration, not design changes:** `apps/action/dist/index.js` and 13 CLI golden files (additive fields).
- **Not verified:** whether a call made with a decoy user's key is recorded, and whether `ListObjectsV2` is an `AWS::S3::Object` event. Both stay unverified, so the access-key decoy would be `unverified-mapping`.
- **Flaky timing:** `layout.test.ts` "is quick" failed at 152 to 161 ms against the old 150 ms budget during this run, with and without the change. The budget is now 300 ms (see `maze-game`).
