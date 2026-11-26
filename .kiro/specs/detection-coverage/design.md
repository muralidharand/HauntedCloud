# Design Document

## Overview
Detection coverage is one new engine module, `packages/engine/src/detection/`, that runs after the graph is built and fills `Edge.logged` from the logging resources of the plan. Four parts:
1. **Facts**: the mapper records logging configuration, node region and network placement as plain data on `NormalizedResource.detection` (a new optional field). Nothing is defaulted: an unstated fact is absent.
2. **Mapping and evaluation**: a verified table (`mappings.ts`) says which log source records which edge kind. Small evaluators (`cloudtrail.ts`, `flow-log.ts`, `api-gateway.ts`, `alerts.ts`) turn the facts into `true` / `false` / `null` with a reason, by the rule "false versus null" in `detection-coverage.md`.
3. **Path result**: stealth, counts and label per attack path, from the step values (least-logged edge of a collapsed step).
4. **Visibility fixes**: generators in `remediation/fixes/` that add the logging that makes a silent step `true`, a new `visibility` selection in the remediation framework, validation with `detection` before/after, and the residual `monitoring` mitigation.

The UI work is small: badges and a dotted edge style in the analyst view, an invisible corridor and a translucent ghost in the maze.

### Design decisions
1. **Facts travel on `NormalizedResource`.** `scan(input)` only receives `NormalizedResource[]`, never raw Terraform. The cleanest channel is a new optional, strict field `detection` (zod) that the mapper fills and the builder ignores. It adds no node, edge or finding, so graph construction, ids and the answer keys are unaffected. (Alternative rejected: a side map like `edgeSources`; `scan()` does not receive `mapAndLink`'s side outputs, so every caller and the web worker would need a new argument.)
2. **Annotate before the path search, on a copy.** `scan()` builds the graph, runs `analyzeDetection` (returns a copy of the graph with `logged` filled, plus per-edge results), then runs the existing analyses on the annotated copy. No analysis reads `logged`, so attack paths, choke points and the min cut are identical to a scan without detection (property 18, tested by running both). `buildGraph` still leaves `logged` null. `ScanOptions.detection: false` skips the pass. (Alternative rejected: annotating after path search and re-mapping steps; it needs a second walk over every path and every consumer of `steps[].logged`.)
3. **Step value = least-logged of its edges.** One function, `stepLogged(edges)` in `analysis/collapse.ts`, used by `attack-paths.ts` (replacing `primary.logged`) and by the detection path result. `edgeDetail` keeps the per-edge value.
4. **Alerts are a separate channel.** `alerts` live in the detection result only (per edge, union per step). They never enter `Edge.logged`, `PathStep`, stealth or labels.
5. **Absence is complete, Unknown is not.** The plan is taken as the whole account for the logging kinds the mapper understands. No resource of a kind gives `false`; a resource the mapper cannot evaluate (Unknown attribute, unsupported selector field, parse warning) gives `null` for every edge it might cover.
6. **Rows prove only what the docs prove.** Each row has a `proves` flag (`both`, `false-only`, `none`). The code cannot return `true` from a `false-only` row, and returns `null` for a `none` row; a test enforces this against the steering table.

### Verification of the mapping (first design step, done 2026-11-18)
The mapping was verified with the AWS Documentation MCP server (`search_documentation`, `read_documentation`). Every row, its verdict and its URL is in the table of `.kiro/steering/detection-coverage.md`. What the documentation settled and what it left open:

| Question | Result |
| --- | --- |
| S3 object reads/writes recorded? | Only as data events (`AWS::S3::Object`), by bucket and prefix, split into Read and Write; off by default. `GetObject` is a Read data event. Proves `true` and `false`. |
| Lambda invoke and DynamoDB item operations | Data events (`AWS::Lambda::Function`, `AWS::DynamoDB::Table`), off by default. The pages do not say which of them are Read or Write, so a selector that is not `All` gives `null`. |
| Lambda function URL | `InvokeFunctionUrl` is a data event and "by default CloudTrail doesn't log" it. The Lambda data event table lists only `Invoke` for `AWS::Lambda::Function`, so nothing says a selector covers `InvokeFunctionUrl`: proves `false` only. |
| Secrets Manager, IAM, STS | All API calls are CloudTrail management events (on by default). Region: a single-region trail records its home Region only; IAM and STS events are global service events, recorded in `us-east-1` and delivered to a trail with `include_global_service_events` true (a single-region trail only when it is in `us-east-1`). Re-verified 2026-11-18 (cloudtrail-concepts.html "Global service events"; id_credentials_temp_region-endpoints.html). `escalate` (IAM, no regional endpoint): a single-region trail in `us-east-1` with global events on proves `true`. `assume` (STS): a regional-endpoint call is delivered only by the trail of that Region and the edge does not name the endpoint, so only a multi-region trail proves `true`; a single-region trail gives `null`. |
| `iam:PassRole` | Permission-only, no API call (verified earlier in the project). The recorded event would be the consuming service's call, which the edge does not name: `null`. |
| VPC flow logs | Scope VPC, subnet or network interface; traffic accepted, rejected or all. Traffic to and from `169.254.169.254` (instance metadata) is explicitly not captured. |
| IMDS credential retrieval in CloudTrail | No page found that says whether it is or is not recorded: `runs-as` from EC2 is `null`. |
| RDS queries | Only RDS Data API calls are CloudTrail events; no verified page covers connection queries: `null`. |
| Bedrock | Invocation logging lists `bedrock-runtime` operations (`Converse`, `InvokeModel`, stream forms), off by default; an agent call is not listed there. Re-verified in task 4.3 (2026-11-18): `InvokeAgent` is a CloudTrail data event for resource type `AWS::Bedrock::AgentAlias`, not logged by default. The agent row proves `false` only (a selector gives `null`: the plan has no alias ARN). |
| API Gateway | Access logging is per stage (`accessLogSettings.destinationArn`). |
| GuardDuty | Finding families verified for credential exfiltration (EC2 and Lambda/ECS) and `PrivilegeEscalation:IAMUser/AnomalousBehavior`. Used only for `alerts`. |

Consequences for the haunted houses are computed in "Answer keys" below. The Manor is NOT silent end to end: its `runs-as` step is `null`.

## Architecture

### Package layout (per `structure.md`)
```
packages/engine/src/detection/
  types.ts            zod schemas: facts, edge/step/path results (strict)
  mappings.ts         the verified rows (single definition) + `proves` rule
  facts.ts            readers: facts of a node address, region and placement lookups
  cloudtrail.ts       trail verdicts for management and data events
  flow-log.ts         flow log verdict for a node's placement
  api-gateway.ts      stage access log verdict
  alerts.ts           GuardDuty alert rows
  analyze.ts          analyzeDetection(graph, resources) -> { graph, edges }
  path.ts             pathDetection(paths, edges) -> per-path stealth, counts, label
  index.ts            re-exports
packages/engine/src/parsers/aws/logging-facts.ts   mapper side: RawResource -> facts
packages/engine/src/remediation/fixes/visibility/  six generators + select.ts (cheapest candidate)
```
`analysis/collapse.ts` gains `stepLogged`. `parsers/aws/arn.ts` gains `statedRegionOf(raw)` (own `region`, else provider region, else undefined); `regionOf` keeps its us-east-1 fallback for ARN synthesis only.

### Data flow
```
RawResource[] --mapAndLink--> NormalizedResource[] (+ detection facts)
   --GraphBuilder--> graph (logged = null)
   --analyzeDetection--> graph' (logged filled), edgeResults
   --analyzeAttackPaths / chokePoints / minimalFixSet (on graph')--> paths with step.logged
   --pathDetection--> scan().detection
```

## Components and Interfaces

### Facts on `NormalizedResource` (`graph/model.ts` + `detection/types.ts`)
```ts
type Tri = boolean | 'unknown';                       // 'unknown' = Unknown sentinel or unparseable
type ReadWrite = 'All' | 'ReadOnly' | 'WriteOnly' | 'unknown';

interface DataSelector {                               // one classic data_resource or one advanced selector
  type: 'S3' | 'Lambda' | 'DynamoDB';
  scope: 'all' | { prefixes: string[] } | 'unknown';   // ARN prefixes, e.g. arn:aws:s3:::bucket/
  readWrite: ReadWrite;
  evaluable: boolean;                                  // false when an advanced selector uses a field the engine does not model
}
type LoggingFacts =
  | { kind: 'cloudtrail'; enabled: Tri; multiRegion: Tri; organization: Tri; homeRegion?: string;
      management: { included: Tri; readWrite: ReadWrite; evaluable: boolean };
      dataSelectors: DataSelector[] | 'unknown' }
  | { kind: 'flow-log'; scope: { vpc: string } | { subnet: string } | 'interface' | 'unknown'; traffic: 'ACCEPT' | 'REJECT' | 'ALL' | 'unknown' }
  | { kind: 'guardduty'; enabled: Tri }
  | { kind: 'bedrock-invocation'; enabled: Tri }
  | { kind: 'api-stages'; stages: Array<{ accessLog: Tri }> };   // folded onto the REST API node

interface ResourceFacts {
  region?: string;                                     // stated only
  network?: { vpc?: string; subnets: string[] } | 'unknown';   // addresses of aws_vpc / aws_subnet
  logging?: LoggingFacts;
}
// NormalizedResourceSchema: + detection: ResourceFactsSchema.optional()
```
The mapper (`logging-facts.ts`) derives:
- **Trails**: `enable_logging` (default true), `is_multi_region_trail` (default false), `is_organization_trail`, `include_management_events` and `read_write_type` from `event_selector` blocks (defaults true and `All`); `advanced_event_selector` with `field_selector` list: `eventCategory=Management` fills `management`, `eventCategory=Data` + `resources.type` + `resources.ARN` (`equals`, `starts_with`) + `readOnly` fill a `DataSelector`; any other field (`eventName`, `userIdentity.arn`, `eventSource`...) sets `evaluable: false`. Classic `data_resource.type` `AWS::S3::Object`, `AWS::Lambda::Function`, `AWS::DynamoDB::Table` with `values` (`arn:aws:s3` means all). A `values` entry that is an Unknown reference gives `scope: 'unknown'`. Both classic and advanced selectors absent: `dataSelectors: []`.
- **Network placement** of `aws_instance` (`subnet_id`), `aws_lb` (`subnets`), `aws_ecs_service` (`network_configuration.subnets`), `aws_db_instance` (`db_subnet_group_name` resolved to its `aws_db_subnet_group.subnet_ids` when that type is present): follow references to the `aws_subnet` address, then its `vpc_id` reference to the `aws_vpc` address. `aws_vpc` and `aws_subnet` stay `context` types (silently skipped as nodes); only addresses are recorded. A missing or Unknown subnet gives `network: 'unknown'`.
- **Flow logs**: `vpc_id` or `subnet_id` reference or literal; `eni_id` gives `'interface'`; `traffic_type` literal.
- **API stages**: `aws_api_gateway_stage` becomes a satellite of `aws_api_gateway_rest_api` (owner path `rest_api_id`); each stage adds `{ accessLog }` to the REST API node's `api-stages` facts (`access_log_settings.destination_arn` present means true, absent false, Unknown `'unknown'`).
- **Types added to `type-map.ts`**: `aws_guardduty_detector` -> `node('logging','guardduty')`, `aws_flow_log` -> `node('logging','flow-log')`, `aws_bedrock_model_invocation_logging_configuration` -> `node('logging','bedrock-invocation')`, `aws_api_gateway_stage` -> satellite. Logging nodes have no edges; their only effect on the graph is a new node.

Snapshot impact: none of the three fixtures contains one of the new types (they contain `aws_cloudtrail` and, for the lab, REST API resources without a stage). Their graphs, `expected.json` paths, choke points and fix sets do not change; the Possessed Lab gains no warning. Tests that print `meta.nodeCount` do not change either because no new node appears. `aws_cloudtrail` gains facts only.

### `mappings.ts`
```ts
type SourceId = 'cloudtrail-mgmt' | 'cloudtrail-data' | 'vpc-flow' | 'apigw-access' | 'bedrock-invocation';
type Proves = 'both' | 'false-only' | 'none';
interface MappingRow {
  id: string;                         // stable, used in reasons and tests, e.g. 'S3-OBJECT'
  match(edge: Edge, from: Node, to: Node): boolean;   // kind, node type and subtype, never ids
  source: SourceId | null;            // null for rows that prove nothing
  proves: Proves;
  verifiedOn: string;                 // ISO date, <= today
  docs: readonly string[];            // docs.aws.amazon.com URLs; empty only for the two 'none' rows with no page
  note?: string;                      // the open question for a 'none' row
}
export const MAPPING_ROWS: readonly MappingRow[];     // order = steering table order; first match wins
export const ALERT_ROWS: readonly AlertRow[];
```
First match wins; an edge no row matches gets `null`, reason `unverified-mapping`. The sync test parses the two steering tables and compares id, kind, `proves`, date and URLs. A row has `verifiedOn` and `docs` or it is not exported (a type-level guard plus a test).

### Evaluation (`analyze.ts`)
```ts
export interface EdgeDetection { key: string /* from|kind|to */; logged: boolean | null; sources: SourceId[]; alerts: string[]; reason: Reason }
export function analyzeDetection(graph: SecurityGraph, resources: readonly NormalizedResource[]):
  { graph: SecurityGraph; edges: EdgeDetection[] };      // edges sorted by key
```
For each edge: find the row; call the evaluator of `row.source`; if the verdict is `true` and `row.proves !== 'both'` the verdict becomes `null` (`unverified-mapping`). Then `alerts` from `ALERT_ROWS` if a detector with `enabled === true` exists. Verdict values use one combiner for several candidates (several trails): any `true` wins; else any `null` gives `null`; else `false`.

**CloudTrail** (`cloudtrail.ts`), per trail, for an edge with event Region R and direction D (`read`, `write`, or `either`):
1. `enabled === false` -> `false` (`source-disabled`); `'unknown'` -> `null` (`unknown-config`).
2. `organization !== false` -> `null` (`external-config`) (a trail that the plan marks organization-wide may cover or not; the member account is not in the plan).
3. Region: `multiRegion === true` passes; `multiRegion === 'unknown'` -> `null`; single-region needs R and `homeRegion` both stated and equal, else `null` (`region-unknown`) or `false` (`region-mismatch` is part of `scope-mismatch`) when both are stated and differ. For IAM/STS rows R is not used: `escalate` with a single-region trail is `true` when `homeRegion` is stated and equals `us-east-1` and `globalServiceEvents` is true, else `null` (`region-unknown`); `assume` with a single-region trail is `null` (`region-unknown`). A multi-region trail needs `globalServiceEvents` true (false gives `null`, `unknown-config`).
4. Management rows: `management.included === false` -> `false` (`scope-mismatch`); `'unknown'` or `evaluable === false` -> `null`; the selector `readWrite` must cover D (rules in the steering file); otherwise `false` for an explicit mismatch of a classified direction, else `null`.
5. Data rows: find selectors of the row's `type` (`S3`, `Lambda`, `DynamoDB`): none in the trail -> `false` (`no-source`); `dataSelectors === 'unknown'` -> `null`; for each selector: `evaluable === false` or `scope === 'unknown'` -> `null`; `scope === 'all'` or a prefix that starts the target ARN (bucket ARN plus `/`, function ARN, table ARN) and `readWrite` covers D -> `true`; a prefix that does not match or a direction that does not match -> `false` (`scope-mismatch`). An S3 prefix longer than `arn:aws:s3:::<bucket>/` covers only part of the bucket: `null`. Target ARN comes from the node's facts via `arn.ts` (planned ARN, else synthesized).
6. Lambda function URL row: `false` when no selector of type `Lambda` exists in any enabled trail, else `null`.

**VPC flow logs** (`flow-log.ts`) for `network` edges: no `flow-log` resource in the plan -> `false` (`no-source`). Otherwise, if the target node's `network` is `'unknown'` or absent -> `null`; per flow log: `scope === 'unknown'` or `'interface'` -> `null`; scope VPC or subnet that contains the node's VPC/subnets and `traffic` is `ACCEPT` or `ALL` -> `true`; `REJECT` -> `false`; scope that does not contain the node -> `false` (`scope-mismatch`); `traffic === 'unknown'` -> `null`. Combined by the common combiner.

**API Gateway** (`api-gateway.ts`): `api-stages` facts of the REST API node: no stage -> `null` (`unknown-config`: the plan has no stage to judge); any `accessLog === 'unknown'` -> `null`; all `true` -> `true`; any `false` -> `false`.

**Alerts** (`alerts.ts`): the matching `ALERT_ROWS` families, sorted, when a `guardduty` fact with `enabled === true` exists in the plan.

Edge region R: the target resource's `facts.region` for regional services (secret, Lambda, DynamoDB, S3 bucket, RDS); never set for `assume`, `escalate`. Trail `homeRegion` is the trail's own `region` or the provider region, stated only.

**Annotation**: `annotate(graph, results)` maps each edge to `{ ...edge, logged }` and keeps edge order and everything else identical. A test asserts deep equality with the input graph after resetting `logged` to `null`.

### Path result (`path.ts`)
```ts
interface StepDetection { from: string; to: string; kind: EdgeKind; logged: boolean | null; sources: SourceId[]; alerts: string[]; reason: Reason }
interface PathDetection { id: string; stealth: number; loggedSteps: number; silentSteps: number; unknownSteps: number;
                          label: 'silent end to end' | 'visibility unknown' | null; steps: StepDetection[] }
```
Step `logged` = `stepLogged(step.edges)`; `sources` = sorted union of the sources of the edges whose value is `true`; `reason` = the reason of the edge that decided the value (the first `false`, else the first `null`, else the first `true`); `kind` is the primary kind. `stealth` = `silentSteps / steps.length` (not rounded in the engine). `scan()` result gets `detection: { edges: EdgeDetection[]; paths: PathDetection[] }`, exported schemas `EdgeDetectionSchema`, `PathDetectionSchema`, `DetectionResultSchema`; `AnalysisResultSchema` gains `detection` with an empty default (so old callers and the example graph still parse).

### `collapse.ts` change
```ts
export function stepLogged(edges: readonly { logged: boolean | null }[]): boolean | null {
  if (edges.some((e) => e.logged === false)) return false;
  if (edges.some((e) => e.logged === null)) return null;
  return true;
}
```
`attack-paths.ts` sets `PathStep.logged = stepLogged(step.edges)`. `EdgeDetail.logged` stays per edge. The step order of `edges` does not matter.

### `scan.ts`
After `build`, if `options.detection !== false`: `const det = analyzeDetection(built.graph, resources)`; use `det.graph` for `analyzeAttackPaths`, `chokePoints`, `minimalFixSet` and the returned `graph`; after the path analysis `detection = { edges: det.edges, paths: pathDetection(analysis.attackPaths, det.edges) }`. `ScanOptions` gains `detection?: boolean` (default true). Everything else is unchanged.

### Visibility fixes (`remediation/fixes/visibility/`)
These answer a silent step, not an FC rule, so they are not `FixGenerator`s. They share `GeneratorDraft`, `BuiltFix`, patch ops, parameters and the renderers.
```ts
interface VisibilityGenerator {
  id: 'trail-data-events-s3' | 'trail-data-events-lambda' | 'trail-data-events-dynamodb'
     | 'trail-enable-logging' | 'flow-log-add' | 'apigw-stage-access-log';
  resourceTypes: readonly string[];
  tier: 1 | 2 | 3;                                        // 1 edit an existing resource, 2 enable a disabled one, 3 create
  newResources(draft: GeneratorDraft): number;
  propose(input: { ctx: RemediationContext; step: StepDetection; target: RawResource }): GeneratorResult;
}
```
- **Selection `visibility`**: `proposeVisibility(ctx, stepKey)` where `stepKey = "<from>|<to>"` of a step with `logged === false`. A step that is not silent returns an empty plan with reason `not-silent` (no proposal, nothing to validate). It calls every generator whose row condition matches the step's decisive edge, drops the ones that cannot apply, and orders candidates by (new resources, tier, id). The first is offered as the recommended proposal and the rest as alternatives (same plan structure the framework already uses for several proposals on one site). It is never part of `fixSet`, fix-all or the minimal fix set.
- **Edits** (ops on `RawResource`, existing op set only, no new op):
  - `trail-data-events-s3` / `-lambda` / `-dynamodb`: on the trail that the evaluator reported as closest (enabled, multi-region or home Region equal to the target's): when the trail uses `advanced_event_selector`, `add-item` one selector with `eventCategory=Data`, `resources.type`, `resources.ARN` `equals` the target ARN (S3: bucket ARN `starts_with` `arn:aws:s3:::<bucket>/`), plus `readOnly` per direction (S3 only; Lambda and DynamoDB use no `readOnly` field because the docs do not classify them); when it uses `event_selector` or none, `add-item` one `event_selector` with `read_write_type` (`ReadOnly` for a `read` edge, `WriteOnly` for `write`, `All` when both kinds are on the step or for Lambda/DynamoDB), `include_management_events` set to the trail's current value (default true, so the management behaviour does not change when the first `event_selector` replaces the default), and one `data_resource` with the type and the ARN. If the trail is disabled the same proposal also `set`s `enable_logging = true` (tier 2). The ARN is the planned or synthesized ARN literal, never a reference (same reason as policy ARNs in `remediation.md`).
  - `trail-enable-logging` (rows `assume`, `escalate`, secret reads): `set is_multi_region_trail = true` and `enable_logging = true` and `include_management_events = true` on an existing trail, whichever of those is currently the blocker.
  - `flow-log-add` (row `network`): `add-resource` `aws_flow_log` with `traffic_type = "ALL"` and `vpc_id` = the node's VPC address reference; `log_destination` is a parameter (`arn`, required, placeholder `<LOG_DESTINATION_ARN>`) because the plan has no destination the engine may choose. Always `needs-parameters` unless the plan has exactly one S3 bucket or log group used by another flow log (then prefilled as a suggestion).
  - `apigw-stage-access-log` (row API Gateway): `set access_log_settings.destination_arn` on the stage lacking it (parameter `arn`, required, placeholder `<LOG_GROUP_ARN>`).
  - A new trail (no trail in the plan) is a tier 3 proposal of `trail-data-events-*` and `trail-enable-logging`: `add-resource` `aws_cloudtrail` with `s3_bucket_name` as a required parameter (`<TRAIL_BUCKET>`); it never invents a bucket.
- **The Manor's fix**: step `role.web -> bucket customers` (`read`) is silent. The existing trail `manor-trail` is enabled, single-region with no `region` of its own; the provider region and the bucket's region are both `us-east-1`. `trail-data-events-s3` (tier 1, no new resource) adds `event_selector { read_write_type = "ReadOnly", include_management_events = true, data_resource { type = "AWS::S3::Object", values = ["arn:aws:s3:::<bucket>/"] } }`. Its bucket value is the planned `bucket` attribute. No parameter is needed, so the proposal is `ready`. After the patch the S3 row evaluates `true` and the step is logged. Text: "Records S3 object reads on this bucket in CloudTrail. It does not alert anyone and does not stop the read."
- **Validation** (`remediation/validate.ts`): the re-scan result already contains `detection`. `detection` for the validation is built from `before.detection.paths` and `after.detection.paths` matched by `nodes.join('>')` (listed paths only; no enumeration beyond the scan's k). `silentStepsBefore/After` = counts over those listed paths' steps. `no-visibility-gain` is set when the plan is a `visibility` selection and the targeted path (the first listed path that contains the targeted step) does not have `stealthAfter < stealthBefore`. For every other selection `detection` is still reported (hardening and closed paths can change it) and the flag is never set. Reachability, min cut, exposed sensitivity and blast radius are computed as today, so a visibility plan shows zero change there.
- **Residual mitigation** (`residual.ts`): `mitigationsFor` looks up the step in `scan.detection` (the context holds the scan result) and builds the `monitoring` entry per the steering text. `ref` is the generator id when a visibility proposal exists for the step, else `detection-coverage`. The `decoy` entry is unchanged. Tests that expect the "planned" monitoring text are updated.

### Public API (`index.ts`)
`analyzeDetection`, `pathDetection`, `stepLogged`, `MAPPING_ROWS`, `ALERT_ROWS` (read-only, for the docs page and the UI legend), the result types and schemas, `proposeVisibility`. Apps import them only from `@hauntedcloud/engine`.

### Analyst view (`apps/web/src/analyst/`)
- `tokens.ts`: `UNLOGGED_EDGE_STYLE = { lineStyle: 'dotted', width: 3 }` (game-design.md).
- `graph-style.ts` / `graph-elements.ts`: an edge element gets `logged` from `scan.detection.edges` by key; the Cytoscape style `edge[logged = "false"]` sets the dotted style. The selector value is text taken from the engine, no computation.
- `EdgeDetails.tsx`: badge `Logged` / `Not logged` / `Unknown` with distinct icon shapes, source names ("CloudTrail data events", "VPC flow logs"...), reason text, and a separate `May be alerted` badge with the finding family. Source names and reason texts come from a label table in `analyst/wording.ts` keyed by the engine ids.
- `AttackPathsPanel.tsx`: per path `Stealth <round(100*stealth)>%`, label text, and a step list with the three states and alert badges.
- `Legend.tsx`: dotted line row.
- `FixTab.tsx` and `fix.ts`: a "Make steps visible" group per path listing silent steps, choosing the recommended proposal, parameters via the existing `ParameterInput`, validation card with stealth before and after as text, approval through the existing flow. It never appears under "Fix all".
- A test fails if analyst code imports the mapping table or contains a kind-to-source mapping (the legend reads `MAPPING_ROWS` only for text, never to decide).

### Maze (`apps/web/src/game/`)
- `model/corridors.ts`: the collapsed corridor already follows the engine's step rule; it copies `logged` of the engine step (`scan.detection` step for the corridor's node pair, else the step from the listed path) into `Corridor.logged`. The corridor is built for node pairs that are on listed paths or in the visible set; for a pair not on a listed path `logged` is read from `scan.detection.edges` with `stepLogged` over the pair's edges (exported by the engine, not reimplemented).
- `model/constants.ts`: `INVISIBLE_CORRIDOR_ALPHA = 0.35`, `UNLOGGED_MARKER_ALPHA = 0.45`.
- `theme.ts`: row "Invisible ghost corridor" (state label `not logged`) next to the existing "Invisible ghost" row.
- Renderer: a corridor with `logged === false` draws its floor tiles at the alpha with a dashed outline and an accessible text label; the ghost sprite sets its alpha to `UNLOGGED_MARKER_ALPHA` while its current corridor is unlogged. `window.__hcMaze` exposes `corridors[].logged` and `ghost.alpha` (read-only, e2e build only).

## Data Models
New strict zod schemas in `detection/types.ts`: `ResourceFactsSchema`, `EdgeDetectionSchema`, `StepDetectionSchema`, `PathDetectionSchema`, `DetectionResultSchema`. Changed schemas: `NormalizedResourceSchema` (+ `detection` optional), `AnalysisResultSchema` (+ `detection`, default empty), `ScanOptions` (+ `detection`), the validation schema (+ `detection`, + flag `no-visibility-gain`), selections (+ `visibility`), `MitigationSchema` unchanged.

### Answer keys
`expected.schema.json` attack paths gain three REQUIRED fields (the keys of all three houses are updated in the same change): `logged` (array aligned with `edgeKinds`, each `true`, `false` or `null`), `stealth` (number, `silentSteps / steps`, 2 decimals) and `label` (`"silent end to end"`, `"visibility unknown"` or `null`). Required rather than optional (a deviation from requirement 9.1's wording): the three houses are the only keys and an optional field would let a house silently lose coverage. `haunted-houses.md` gets the alignment and derivation rules before the keys are written.

Values derived by hand from each `main.tf` and the verified table (never from engine output; the key task repeats the derivation and any difference is reported):

| House / path | `logged` (edge kinds in order) | stealth | label |
| --- | --- | --- | --- |
| Manor P1 (`network, runs-as, read`) | false (no flow log), null (EC2 `runs-as`), false (trail without data events) | 0.67 | visibility unknown |
| Asylum P1 (`invoke, invoke, runs-as, pass-role, read`) | false (Lambda URL, no Lambda data events), null, null, null, true (secret read, single-region trail in the provider region) | 0.2 | partly visible |
| Asylum P2 (adds `credential`) | false, null, null, null, true, null | 0.17 | partly visible |
| Possessed Lab P1 (`assume, read`) | null (single-region trail, STS), false (S3 without data events) | 0.5 | visibility unknown |
| Possessed Lab P2 (`network, network, runs-as, read`) | false, false, null, false (DynamoDB without data events) | 0.75 | visibility unknown |
| Possessed Lab P3 (`network, network, runs-as, read`) | false, false, null, true (secret read) | 0.5 | partly visible |
| Possessed Lab P4 (`assume, assume, read`) | null, null, false | 0.33 | visibility unknown |
| Possessed Lab P5 (`assume, assume, read`) | null, null, true | 0 | partly visible |
| Possessed Lab P6 (`invoke, prompt, runs-as, read`) | null (REST API with no stage in the plan), false (Bedrock agent, no `AWS::Bedrock::AgentAlias` selector; changed in task 4.3), null, false (S3) | 0.5 | visibility unknown |

All three states occur (`true`: the secret reads; `false`; `null`), so no fixture change is needed. No house has a path whose steps are all `false`, so "silent end to end" is exercised by unit and property tests on synthetic plans, not by a fixture. The Manor story is "two of three steps unlogged, one unknown". This is a result of the verified table, not a rule choice; if a later verification proves IMDS credential retrieval is not recorded, the `runs-as` row becomes `false`, the Manor key changes to `[false, false, false]`, "silent end to end", and nothing else changes.

## Error Handling
- Unparseable or Unknown logging attributes: the fact holds `'unknown'`, the mapper emits one `warning` per resource, the analysis returns `null` (`unknown-config`). Never a throw.
- An edge no row matches: `null`, `unverified-mapping`.
- Malformed `detection` facts on an input resource (hand-written `NormalizedResource`): zod error `INVALID_RESOURCE`, like other fields.
- `analyzeDetection` on a graph whose resources lack facts (hand-built graphs, the example graph): every row that needs facts gives `null` (`unknown-config`) except rows that prove `false` from the absence of any logging resource of the kind, which need only the resource list.
- Visibility proposals for a step that is not silent, or whose target resource is not in the plan: empty plan with a reason (`not-silent`, `no-target`), never an error.

## Testing Strategy
- **Mapping**: sync test (steering tables vs `mappings.ts`: ids, kinds, `proves`, dates not in the future, `docs.aws.amazon.com` URLs); a `false-only` row never returns `true`; a `none` row always returns `null`.
- **Unit tests per source** in `packages/engine/test/detection/`: `cloudtrail-mgmt.test.ts`, `cloudtrail-data.test.ts` (S3, Lambda, DynamoDB; classic and advanced selectors; read-only, write-only; bucket and all-bucket; prefix; multi-region, single-region matching and differing Region; disabled; organization; Unknown), `vpc-flow.test.ts`, `apigw-access.test.ts`, `bedrock-invocation.test.ts` (parsed, never sets `logged`), `alerts.test.ts`, `false-vs-null.test.ts` (the steering examples), `step-logged.test.ts` (read false + write true on one pair is `false`; null/true mix; permutations), `path.test.ts` (stealth, counts, labels), parser tests per new type with defaults and Unknown values.
- **Property tests** (`packages/engine/test/properties/detection.properties.test.ts`, at least 100 runs, printed seed), naming properties 17 to 22: adding a logging resource never lowers a `true`; detector never changes `logged`; detection changes only `logged` (compare with `detection: false` scan: graph and every analysis field deep-equal except `logged` and `detection`); determinism with full resource permutation and shuffled nested lists; stealth bounds and labels; visibility fix makes its step `true` and changes nothing else; step value is the least-logged and order independent. Generators extend `plan-generators.ts` with several trails, selectors with and without matching resources, disabled detectors, flow logs of each scope, and Unknown attributes.
- **Fixture tests**: scan each house and compare `logged`, `stealth`, `label` with the key; assert all three states appear across the keys; assert paths, choke points and fix sets equal their pre-change values (a snapshot of the old keys' non-detection fields); consistency test extended (`logged.length == edgeKinds.length`, `stealth` recomputed from `logged`, label from the rule).
- **Remediation tests**: each visibility generator on small plans (ops, diff, snippet, parameters), the Manor fix (diff on `main.tf`, validation `silentStepsAfter` smaller, `stealthAfter < stealthBefore`, nothing else changes), `no-visibility-gain` flag, never in fix-all or `fixSet`, residual `monitoring` text for true, false, null, with alerts; update tests that expect the planned text.
- **UI tests** (Vitest): wording per state; tokens test for `UNLOGGED_EDGE_STYLE`; no analyst traversal or mapping (extends the existing guard); game model `logged` per corridor for the three houses; theme names; engine code free of Halloween names.
- **Playwright**: Manor attack path shows the final step `Not logged` with reason text and the stealth the engine returns; Fix tab, "Make steps visible", select the S3 data event fix, validate (stealth after lower), approve; the step now shows `Logged`; attack paths unchanged. Maze test through `__hcMaze`: the unlogged corridor reports `logged: false` and `ghost.alpha` equals `UNLOGGED_MARKER_ALPHA` on it.
- **Performance**: a 500-resource generated plan with ten trails and twenty flow logs scans inside the 3 second budget; evaluators index resources once per scan.

## Risks and notes
- **Many `null` results.** The verified table leaves `runs-as`, `pass-role`, `credential`, RDS and Bedrock agents `null`, and single-region trails give `null` for IAM/STS. This is intentional and visible in the UI as "Unknown" with a reason; it is not tuned. Re-verification of a row changes the table, the key and the story together.
- **Docs drift.** The table carries dates; the docs page lists them and the CloudTrail page already announces new S3 data event types (Dec 2026). A selector for "all S3 data events" is unaffected.
- **One account, one plan.** An organization trail or a trail defined outside the uploaded files cannot be seen; the UI text for `false` says "the uploaded plan has no logging that records this step", not "this step is never logged".
- **Facts add one optional field to `NormalizedResource`.** Hand-built inputs keep working; their detection results are `null` where facts are needed.
- **`aws_flow_log` and ENI scope.** An interface-scoped flow log gives `null` because the plan does not map interfaces to nodes. Mapping them is a later improvement.
- **Visibility fix scope.** No fix for GuardDuty, Bedrock or rows that cannot prove `true`; alert hardening (enable a detector) is a later spec because it does not change `logged`.
- **Open points left to tasks:** the exact label wording table in `analyst/wording.ts`; the CloudTrail `exclude_management_event_sources` attribute (Secrets Manager is not excludable by documentation read; KMS and RDS Data API are, and no row uses them).

## Revisions after implementation

- **Verified mapping table.** Every row has a date (2026-11-18) and a URL, checked with the AWS Documentation MCP. The Bedrock agent row changed from `none` to `false only` (`InvokeAgent` is a data event, off by default), which moved Possessed Lab P6 step 2 from `null` to `false` and stealth from 0.25 to 0.5. IAM and STS global service events: `escalate` is `true` for a single-region us-east-1 trail with global events on; `assume` stays `null` for single-region trails.
- **Open questions stayed `null`:** `runs-as` from EC2, ECS and Lambda, RDS, `pass-role`, and a Lambda function URL with a selector. No AWS page settles them.
- **Labels.** The label `none` became `partly visible`, and `firstLoggedStep` was added to the engine path result (not to the keys), after the hand-derived keys were confirmed. A path with every step logged has no label. The Manor is "visibility unknown", not "silent end to end".
- **Visibility fixes** reuse the remediation framework as hardening. A generator is offered only when the evaluator says the step is recorded after the edit.
- **Property 21 failed on a random seed** at the final run: for a trail with no selector, the first classic `event_selector` replaced the default management events with a read-only selector. The data selector is now written with `include_management_events = false`, and a regression test was added.
- **Renames:** `detection/path.ts` is `path-result.ts` (an ESLint rule forbids a `path` import); `GHOST_UNLOGGED_ALPHA` is `UNLOGGED_MARKER_ALPHA` (the model uses no themed words); the maze test hook is `window.__hcMaze`.
- **Placeholder text replaced:** the residual `monitoring` mitigation is no longer "planned". Two existing assertions were updated for that.
- **Workflow.** The spec ran as one worker session with two hard stops for the user. The run is recorded in `docs/KIRO_USAGE.md`.
