---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/analysis/detection*", "packages/engine/src/detection/**", "packages/engine/test/detection/**", "packages/engine/src/remediation/**", "apps/web/src/analyst/**", "apps/web/src/game/**", ".kiro/specs/detection-coverage/**"]
---

# Detection coverage (shared values)

"Can your logs see the ghost?" For every edge, decide whether the step would be RECORDED in a log by the logging in the plan, and separately which alerts may fire. Every module, test and UI of the `detection-coverage` spec uses exactly these values. Node and edge vocabulary is in `graph-model.md`; the remediation framework is in `remediation.md`. Change a value here first. Code: each value lives in one module under `packages/engine/src/detection/` and nothing else restates it.

## Vocabulary
- **Log source**: a source that RECORDS events (ids below). `logged` is true when at least one log source records the edge. GuardDuty is NOT a log source: it never sets `logged`.
- **Alert source**: GuardDuty. It gives a separate per-step `alerts` list (finding families that may fire) and never changes `logged`, stealth or the labels.
- **Edge**: the analysis fills every edge. **Step**: all parallel edges between one ordered node pair (`risk-scoring.md`). A step takes the LEAST-logged value of its edges (the attacker picks the quietest kind): `false` if any edge is `false`, else `null` if any edge is `null`, else `true`. The step's `alerts` is the sorted union of its edges' alerts.
- **Detection result**: per edge `{ logged, sources[], alerts[], reason }`. `sources` lists the log source ids that record the edge (empty unless `logged` is true). Only `logged` is stored on the graph edge.

## Log source ids (record events)
| id | What it is | Needs in the plan |
| --- | --- | --- |
| `cloudtrail-mgmt` | CloudTrail management events | `aws_cloudtrail` that is logging, includes management events, and covers the event's region |
| `cloudtrail-data` | CloudTrail data events: S3 object-level, Lambda invoke, DynamoDB item-level | `aws_cloudtrail` with an event selector or advanced event selector that matches the target resource and the read/write direction |
| `vpc-flow` | VPC flow logs | `aws_flow_log` whose scope (VPC, subnet) covers the node and whose `traffic_type` includes accepted traffic |
| `apigw-access` | API Gateway stage access logs | every stage of the API has `access_log_settings` with a destination |
| `bedrock-invocation` | Bedrock model invocation logging | `aws_bedrock_model_invocation_logging_configuration` (no mapping row uses it yet: see the table) |

## false versus null (the rule)
- `false` = the mapping row is VERIFIED for `false` (see "Proves" in the table) AND none of the log sources that could record this step is present and enabled in the plan. Examples: a `network` step with no `aws_flow_log` in the plan; an S3 object read when the trail has no data event selector for the bucket.
- `null` (unknown) = the mapping row is unverified (pending, or the docs are unclear: the row says why), OR the plan leaves the relevant configuration Unknown (an Unknown attribute, an unresolved reference, an event selector the engine cannot evaluate, a node whose region or network placement is not stated), OR the only candidate is a trail outside the plan (`is_organization_trail`).
- `true` = the row is verified for `true` AND a log source in the plan records it with every condition proven.
- A plan with no logging resource of a kind is complete for that kind: the absence is `false`, not `null`. A plan that cannot be read for that kind (parse warning, Unknown) is `null`.
- Never guess `false` to look good or `true` to look safe. Rules are never tuned to match an answer key.
- Reason codes: `covered`, `no-source`, `source-disabled`, `scope-mismatch`, `region-unknown`, `unverified-mapping`, `unknown-config`, `external-config`.

## Path result
- `stealth` = (steps with `logged === false`) / (all steps), 0 to 1, rounded to 2 decimals in display only. Counts `loggedSteps`, `silentSteps`, `unknownSteps` are reported with it. Unknown steps are never counted as logged or silent.
- Label `silent end to end`: every step is `false` (so `unknownSteps` = 0 and `stealth` = 1). A path with at least one `null` step and no `true` step is labelled `visibility unknown`. A path with a `true` step has no label.
- `alerts` are shown per step ("may be alerted") and never change `stealth` or the label.

## Mapping table (edge kind to log source), verified 2026-11-18
Lives in code at `packages/engine/src/detection/mappings.ts`; a test keeps this table and the code in sync (as the fix cost rubric is). The `Verified on` and `Documentation` cells are filled with the AWS Documentation MCP server (search and read) and every row without both yields `null` with reason `unverified-mapping`. `Proves` says which of `true` and `false` the documentation supports. A row never proves more than its documentation.

CloudTrail region rule (all CloudTrail rows): a multi-region trail records events from all enabled Regions; a single-region trail records only its home Region (its own `region`, else the provider region). The Region of an event is the region of the target resource when the service is regional (secrets, Lambda, DynamoDB, RDS), and unknown for IAM and STS (global service endpoints). A single-region trail covers an event only when both regions are stated and equal; if either is not stated, the result is `null` (`region-unknown`).
Trail applicability: `enable_logging` false means the trail records nothing. Management events: `include_management_events` true (default) in a classic selector, or no advanced selector that excludes them. Read/write: for management events a `read` edge is a read-only event and a `write` edge a write-only event (docs definition); selector `read_write_type` `All` covers both, `ReadOnly` only reads, `WriteOnly` only writes. Where the docs do not state the classification (assume, escalate, Lambda Invoke, DynamoDB items) a selector that is not `All` gives `null`.

| Edge kind / subtype | Records | Proves | Verified on | Documentation |
| --- | --- | --- | --- | --- |
| `network` into a compute, entry (load balancer) or data (RDS) node that sits in a VPC | `vpc-flow`: flow log scope VPC or subnet containing the node's subnet, `traffic_type` `ACCEPT` or `ALL` (a successful connection is accepted traffic). `false` when the plan has no `aws_flow_log` or none whose scope is known and excludes the node or covers rejected traffic only. `null` when the node's placement is unknown, a flow log's scope is an interface (the node's interface is not in the plan) or Unknown | true, false | 2026-11-18 | https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-basics.html |
| `invoke` from `internet` into an API Gateway REST API entry | `apigw-access`: every stage of the API has `access_log_settings.destination_arn`. `false` when at least one stage of the API has none. `null` when the plan has no stage for the API or a value is Unknown | true, false | 2026-11-18 | https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-access-logging.html |
| `invoke` from `internet` into a Lambda function URL entry | `cloudtrail-data` (`InvokeFunctionUrl` is a data event, not logged by default). `false` when no enabled trail has a Lambda data event selector. When a selector exists the result is `null`: the docs do not say that the `AWS::Lambda::Function` selector includes `InvokeFunctionUrl` | false only | 2026-11-18 | https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html |
| `invoke` from an identity or compute into a Lambda function | `cloudtrail-data`, `AWS::Lambda::Function` selector for the function (all functions or its ARN), `read_write_type` `All` | true, false | 2026-11-18 | https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html |
| `invoke` from a Lambda function URL entry into its function | unclear whether a second event exists | none: `null` | 2026-11-18 | https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html |
| `read` / `write` S3 bucket | `cloudtrail-data`, `AWS::S3::Object` selector for the bucket (all buckets, the bucket, or a prefix; a prefix selector covers only that prefix, so an unknown object prefix gives `null`), read-type or write-type matching the edge kind. `GetObject` is a Read data event, `PutObject` a Write one | true, false | 2026-11-18 | https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html and https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html |
| `read` / `write` DynamoDB table | `cloudtrail-data`, `AWS::DynamoDB::Table` selector for the table, `read_write_type` `All` (data plane events need explicit enablement) | true, false | 2026-11-18 | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/logging-using-cloudtrail.html |
| `read` / `write` Secrets Manager secret | `cloudtrail-mgmt` (all Secrets Manager API calls are management events) | true, false | 2026-11-18 | https://docs.aws.amazon.com/secretsmanager/latest/userguide/monitoring-cloudtrail.html and https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-management-events-with-cloudtrail.html |
| `assume` | `cloudtrail-mgmt` (all IAM and STS API calls are logged). `true` only for a multi-region trail with `All`; a single-region trail gives `null` (`region-unknown`) because STS is reached through global and regional endpoints | true, false | 2026-11-18 | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html |
| `escalate` | same as `assume` | true, false | 2026-11-18 | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html |
| `pass-role` | `iam:PassRole` is permission-only (no API call); the event is the consuming service's call, which the edge does not name | none: `null` | 2026-11-18 | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html |
| `read` / `write` RDS data | CloudTrail records RDS Data API calls only; queries over a database connection are not an API event, and no verified page covers them | none: `null` | 2026-11-18 | https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/logging-using-cloudtrail-data-api.html |
| `invoke` / `prompt` into a Bedrock agent (both are an `InvokeAgent` call) | `cloudtrail-data` (`InvokeAgent` is a CloudTrail data event, recorded only with an advanced event selector for resource type `AWS::Bedrock::AgentAlias`; data events are not logged by default). `false` when no enabled trail has such a selector. When one exists the result is `null`: the selector matches agent alias ARNs and the plan has no alias to compare. Model invocation logging does not list agent calls | false only | 2026-11-18 | https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html and https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html |
| `runs-as` from an EC2 instance (instance metadata credentials) | VPC flow logs do not capture traffic to `169.254.169.254`; no verified page says whether CloudTrail records the retrieval | none: `null` | 2026-11-18 | https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-limitations.html |
| `runs-as` from ECS or Lambda | no verified page | none: `null` | 2026-11-18 | (none found) |
| `credential` | the use of the credential is the next step, not this edge | none: `null` | 2026-11-18 | (none: definition of the edge) |

`bedrock-invocation` is parsed and kept in the logging facts but no verified row uses it yet, so it never sets `logged`. Verification of a Bedrock model-invocation edge is left to a later spec (the graph has no `ai` model node today). Re-verified 2026-11-18 (task 4.3): the open questions for `runs-as` from EC2, `runs-as` from ECS or Lambda, RDS data and a Lambda function URL with a selector stay unsettled (no page found that says more than the rows above); only the Bedrock agent row changed (from `none` to `false only`).

## Alerts (GuardDuty, never sets `logged`)
`alerts` lists GuardDuty finding families that may fire for the step. They are heuristics ("may be alerted"), so the UI never says an attack would be stopped or caught. A family is listed only when the plan has an `aws_guardduty_detector` with `enable` true (default true) and a row below. A detector that is absent, disabled or Unknown lists nothing (and never changes `logged`).

| Edge kind / subtype | Finding family | Verified on | Documentation |
| --- | --- | --- | --- |
| `runs-as` from an EC2 instance | `UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration` (credentials used from outside the instance) | 2026-11-18 | https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-iam.html |
| `runs-as` from ECS or Lambda | `UnauthorizedAccess:IAMUser/ResourceCredentialExfiltration` | 2026-11-18 | https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-iam.html |
| `escalate` | `PrivilegeEscalation:IAMUser/AnomalousBehavior` | 2026-11-18 | https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-iam.html |

## Reading the plan (resources and attributes)
Supported by the parser/mapper (added where missing, with the Unknown-value and redaction rules of `iac-parsing.md`): `aws_cloudtrail` (`enable_logging`, `is_multi_region_trail`, `is_organization_trail`, `include_global_service_events`, `event_selector[]` with `read_write_type`, `include_management_events`, `data_resource[]`; `advanced_event_selector[]` with `field_selector[]`), `aws_guardduty_detector` (`enable`), `aws_flow_log` (`vpc_id`, `subnet_id`, `eni_id`, `traffic_type`), `aws_api_gateway_stage` (`rest_api_id`, `access_log_settings`), `aws_bedrock_model_invocation_logging_configuration`. Defaults: `enable_logging` true, `include_management_events` true, `read_write_type` `All`, GuardDuty `enable` true, `traffic_type` has no default (Unknown or missing gives `null`).
The mapper also records, per node, the facts the rows need: region (the resource's own `region` or the provider constant, only when stated; the `us-east-1` fallback of `arn.ts` is never used for detection), and for VPC nodes the subnet and VPC addresses reached through references. A fact that is not stated is absent, never defaulted.

## Visibility fixes (hardening)
- Generated through the remediation framework as hardening (like `imdsv2-required`): they remove no edge, never close a path, are never part of a minimal fix set, and never count as closing a residual step. Patch ops, parameters, output modes and validation are those of `remediation.md`.
- A visibility fix targets one silent step (`logged === false`) and adds logging that a verified row proves makes it `true`. Generators (one file each, ids stable): `trail-data-events-s3`, `trail-data-events-lambda`, `trail-data-events-dynamodb`, `trail-enable-logging`, `flow-log-add`, `apigw-stage-access-log`. There is no generator for a row that cannot prove `true`, and none for GuardDuty (alerts do not change `logged`; alert hardening is a later spec).
- Cheapest candidate per silent step: fewest new resources, then an edit of an existing resource before enabling a disabled one before a new one, then generator id in code-unit order. When no trail exists and a new one would need a log bucket the plan does not have, the proposal is `needs-parameters` (it never invents a bucket).
- A visibility fix may add a resource (a trail, a log bucket). It must add no edge to the graph; if it does, validation shows the `adds-edge` warning as for any fix.
- Validation (extends the validation result of `remediation.md`): `detection` = `{ silentStepsBefore, silentStepsAfter, listedPaths: [{ path, stealthBefore, stealthAfter, silentBefore, silentAfter }] }` (`path` = `nodes.join('>')`). For a visibility fix, `stealthAfter` of the targeted path must be lower than `stealthBefore`; if it is not, the status is `flagged` with flag `no-visibility-gain`. A visibility fix never changes reachability, the min cut, exposed sensitivity or the blast radius.
- Residual `monitoring` mitigation (replaces the "planned" placeholder in `remediation.md`): `{ kind: 'monitoring', ref, text, available }`: logged true gives "Already recorded by <sources>" (`available: false`); logged false gives the visibility fix text with `ref` = the generator id and `available: true`; logged null gives "Logging for this step cannot be determined from the plan (<reason>)" with `available: false`. When the step has `alerts`, the text adds "GuardDuty may alert (<family>)". The `decoy` mitigation stays "planned".

## UI wording (text, never colour alone)
- Edge badge: `Logged`, `Not logged`, `Unknown`, each with an icon shape and the log source names as text. A separate `May be alerted` badge with the finding family, never merged with the logged badge.
- Path: `Stealth <n>%` and the label `Silent end to end` or `Visibility unknown`.
- Theme names (UI and docs only, in `apps/web/src/game/theme.ts`): corridor not logged = "invisible ghost corridor" (existing row "Invisible ghost"); the ghost is translucent on it. Engine code uses `logged`, `stealth`, `silent`, `alerts`.

## Required properties (fast-check)
Adds to `graph-model.md`.
17. Adding a logging resource (trail, flow log, stage access log, Bedrock logging, or a GuardDuty detector) never turns an edge with `logged === true` into `false` or `null`. A detector never changes any `logged`.
18. The detection analysis changes no edge existence, weight, confidence, kind or evidence, and no attack path (nodes, edge kinds, weights, ids, order, risk): the graph and the scan result are deep-equal except the `logged` fields and the new `detection` fields.
19. Detection is deterministic (shuffled input order, full resource set, gives a deep-equal result).
20. `stealth` is in [0, 1]; a path with every step `false` has `stealth` 1 and the label `Silent end to end`; a path with a `true` step has neither label.
21. Applying a visibility fix never lowers the number of `true` edges, never changes the attack paths, and the targeted step becomes `true`.
22. A step's `logged` is the least-logged of its edges: for any set of parallel edges with values, the step value is `false` if any is `false`, else `null` if any is `null`, else `true`; permuting the edges never changes it.
