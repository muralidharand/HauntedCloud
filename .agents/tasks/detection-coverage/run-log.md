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