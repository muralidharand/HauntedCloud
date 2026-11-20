# Detection coverage: "Can your logs see the ghost?"

HauntedCloud decides, for every step of an attack path, whether the logging in the plan would RECORD it, and separately which alerts may fire. The result is shown per path (stealth, label, "first seen at step N of M") and per edge (Logged / Not logged / Unknown). The values live in `.kiro/steering/detection-coverage.md`; the code is `packages/engine/src/detection/`.

## What is computed
- `Edge.logged` is `true`, `false` or `null`, filled by a separate analysis AFTER the graph is built. It never changes edge existence, weight, confidence, kind or evidence, and never changes an attack path (property tests 17 to 22).
- A step (all parallel edges between two nodes) takes the LEAST-logged value of its edges: `false` if any edge is `false`, else `null` if any is `null`, else `true`. The attacker picks the quietest kind.
- Per path: `stealth` = silent steps (`false`) / all steps; counts of logged, silent and unknown steps; the label `silent end to end` (every step `false`), `visibility unknown` (a `null` step and no `true` step) or `partly visible` (a `true` step and a step that is not `true`); `firstLoggedStep` (1-based index of the first `true` step, or none).
- GuardDuty never sets `logged`. A detector only fills a separate `alerts` list ("may be alerted") for three verified finding families.

## false versus null
- `false`: the mapping row is verified for `false` AND none of the log sources that could record the step is present and enabled in the plan. Examples: a `network` step with no `aws_flow_log` in the plan; an S3 object read with a trail that has no data event selector.
- `null`: the mapping row is unverified (pending, or the AWS documentation is unclear), OR the plan leaves the relevant configuration Unknown (an Unknown attribute, an unresolved reference, a selector the engine cannot evaluate, a node whose Region or network placement is not stated), OR the only candidate is a trail outside the plan (an organization trail).
- `true`: the row is verified for `true` AND a log source in the plan records it with every condition proven.
- A plan with no logging resource of a kind is complete for that kind (`false`); a plan that cannot be read for that kind is `null`. No rule is ever tuned to match an answer key.

## Verified mapping (AWS Documentation MCP server, 2026-11-18)
Every row below has a verification date and documentation URL in `MAPPING_ROWS` (`packages/engine/src/detection/mappings.ts`); a test keeps the code and the steering table identical. "Proves" says which of `true` and `false` the documentation supports; a row never proves more than that.

| Row id | Edge | Records | Proves | Documentation |
| --- | --- | --- | --- | --- |
| NETWORK-FLOW | `network` into a compute, load balancer or RDS node in a VPC | VPC flow logs | true, false | https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-basics.html |
| APIGW-ACCESS | `invoke` from the internet into a REST API | API Gateway access logs (every stage) | true, false | https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-access-logging.html |
| LAMBDA-URL-ENTRY | `invoke` from the internet into a function URL | CloudTrail data events | false only | https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html |
| LAMBDA-INVOKE | `invoke` into a Lambda function | CloudTrail data events | true, false | https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html |
| LAMBDA-URL-TO-FUNCTION | function URL to its function | unclear | none | https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html |
| S3-OBJECT | `read` / `write` S3 bucket | CloudTrail data events | true, false | https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html and https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html |
| DYNAMODB-ITEM | `read` / `write` DynamoDB table | CloudTrail data events | true, false | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/logging-using-cloudtrail.html |
| SECRET | `read` / `write` secret | CloudTrail management events | true, false | https://docs.aws.amazon.com/secretsmanager/latest/userguide/monitoring-cloudtrail.html and https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-management-events-with-cloudtrail.html |
| ASSUME | `assume` | CloudTrail management events (multi-region trail only: STS regional endpoints) | true, false | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html and https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html and https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_region-endpoints.html |
| ESCALATE | `escalate` | CloudTrail management events (IAM global service events in us-east-1) | true, false | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html and https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html |
| PASS-ROLE | `pass-role` | permission only, no API call | none | https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html |
| RDS-DATA | `read` / `write` RDS | only the Data API is a CloudTrail event | none | https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/logging-using-cloudtrail-data-api.html |
| BEDROCK-AGENT | `invoke` / `prompt` into a Bedrock agent (`InvokeAgent`) | CloudTrail data events for `AWS::Bedrock::AgentAlias` | false only | https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html and https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html |
| RUNS-AS-EC2 | `runs-as` from an EC2 instance | no verified page (flow logs exclude 169.254.169.254) | none | https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-limitations.html |
| RUNS-AS-OTHER | `runs-as` from ECS or Lambda | no verified page | none | (none found) |
| CREDENTIAL | `credential` | the use of the credential is the next step | none | (definition of the edge) |

Alerts (GuardDuty, only with an enabled detector in the plan): `runs-as` from EC2, `runs-as` from ECS or Lambda and `escalate`, from https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-iam.html.

CloudTrail region rule: a multi-region trail records events of all enabled Regions; a single-region trail records only its home Region, and a Region that is not stated gives `null`. IAM and STS events are global service events recorded in `us-east-1` for a trail with global service events on.

## The Manor example (real result)
The Manor path is `network, runs-as, read`. Its keys are `[false, null, false]`: no flow log (network `false`), the `runs-as` step from an EC2 instance has no verified log row (`null`), and the trail has no S3 data events (final read `false`). Stealth 0.67, label `visibility unknown`, never seen in the logs. The path is NOT silent end to end: two of three steps are provably unlogged, and the third cannot be confirmed from AWS documentation. This came from the verified table and `main.tf`, not from a rule change.

## Visibility fixes
For a silent step the remediation framework offers hardening that makes it visible: `trail-data-events-s3`, `trail-data-events-lambda`, `trail-data-events-dynamodb`, `trail-enable-logging`, `flow-log-add`, `apigw-stage-access-log`. They add logging only, close no path and are never part of a fix set. A fix is offered only when the evaluator says the step is recorded after the edit; validation shows the stealth before and after and flags `no-visibility-gain` otherwise. A new trail or flow log needs a destination bucket from the user (the engine never invents one). Nothing is applied to a cloud account.

## Limits
- One plan is the whole account for the logging kinds the mapper understands; an organization trail outside the plan gives `null`.
- Rows without a verified page give `null`; the result is intentionally "unknown" for `runs-as`, `pass-role`, `credential`, RDS connections and Lambda URL calls with a selector.
- Logging says what is recorded, never what is noticed or stopped.

## Decoys and alarms
The irstAlertedStep metric and the trap rule (a decoy whose touching step is not logged is rejected) build on this mapping. See [LANTERN_TRAPS.md](LANTERN_TRAPS.md).
