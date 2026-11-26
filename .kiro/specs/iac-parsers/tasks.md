# Implementation Plan

Order: task 1 (graph `confidence`), then the core path the three haunted houses need (tasks 2 to 10), then a checkpoint (11). Tasks marked `*` are optional: the houses do not need them, so they ship after the core path. Requirement numbers refer to `requirements.md`. Commit after each top-level task. No task needs Terraform or network access; the committed `plan.json` files are the inputs.

- [x] 1. Add edge `confidence` to the security graph (prerequisite, Requirement 11)
  - Docs are already updated: `graph-model.md`, `security-graph/requirements.md` and the change note in `security-graph/design.md`
  - [x] 1.1 `model.ts`: add `EdgeConfidenceSchema`, `confidence` on `EdgeSchema` (default `certain`) and on `NormalizedRelationshipSchema` (optional)
    - _Requirements: 11.1, 11.2; security-graph 2.3, 2.11, 2.12, 5.1_
  - [x] 1.2 `edges/common.ts`: `EdgeOverrides.confidence`, pass through in `makeRelationship`
    - _Requirements: 11.2_
  - [x] 1.3 `builder.ts`: default `certain`; duplicate merge gives `certain` if any duplicate is `certain`; add `confidence` as the last tie-breaker in `compareCandidates`
    - _Requirements: 11.2; security-graph 5.5, 5.9_
  - [x] 1.4 `serialize.ts`: write edge keys as `from, to, kind, technique, weight, confidence, evidence, logged`, always writing `confidence`
    - _Requirements: 11.2; security-graph 7.1_
  - [x] 1.5 Tests: schema accepts both values and rejects others, default applies, builder default, merge in both orders (certain+conditional gives certain, conditional+conditional stays conditional), key order, round trip with conditional edges, determinism generators include `confidence`; regenerate only the example snapshot; all existing security-graph tests pass
    - _Requirements: 11.3; security-graph 9.6_

- [x] 2. Parser scaffolding
  - [x] 2.1 Add `severity` (`'error' | 'warning'`, default `'error'`) to `SourceError` in `graph/resource.ts`; update `mergeSources` tests only if needed
    - _Requirements: 1.9_
  - [x] 2.2 Create `parsers/types.ts` (`RawResource`, `Unknown`, `Redacted`, `MappedResource`, `ParserOptions`, accessors `valueAt`/`refsAt`/`isUnknown`/`isRedacted`)
    - _Requirements: 7.1, 2.3, 2.4_
  - [x] 2.3 Create `parsers/limits.ts` (`safeJsonParse` with size and depth limits; returns a Diagnostic instead of throwing)
    - _Requirements: 1.3, 1.11, 8.1_

- [x] 3. IAM statements and `allows` (core of the user-specified tests)
  - [x] 3.1 `iam/policy.ts`: `parsePolicyDocument` (all legal shapes, URL-decoding, malformed-statement dropping with an error, version warning, Unknown policy handling) and `serializePolicy`
    - _Requirements: 5.1, 5.2, 5.13, 5.14, 5.15, 3.3, 3.8_
  - [x] 3.2 `iam/match.ts`: `globMatch` (iterative, no exponential backtracking), `matchPattern` tri-state with policy variables
    - _Requirements: 5.4, 5.7, 8.6_
  - [x] 3.3 `iam/evaluate.ts`: `allows` per the decision order in `iac-parsing.md`; `NotAction`/`NotResource`; conditional handling; malformed input returns `unknown`; imports nothing but `match.ts` and types
    - _Requirements: 5.3, 5.5, 5.6, 5.8, 5.9, 5.10, 5.11, 5.12_
  - [x] 3.4 Property tests (fast-check, at least 100 runs):
    - `Action: "*"` allows every generated action and resource
    - an unconditional matching Deny always gives `deny`
    - adding an Allow never lowers the result
    - policy round trip preserves statements and `allows` answers
    - conditional or policy-variable Allows never give `allow`
    - order independence and action case-insensitivity
    - `globMatch` agrees with a reference regex; pathological pattern `*a*a*a*a*a*a*b` finishes quickly
    - _Requirements: 9.1, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_
  - [x] 3.5 Unit tests: `NotAction`, `NotResource`, Deny, conditions, `${aws:username}` variables, `*` and `?`, escalation action names against `iam:Attach*`, `iam:*`, `*`, malformed statements
    - _Requirements: 9.11_

- [x] 4. Plan loader (`terraform-plan.ts`, loader half)
  - [x] 4.1 Parse and validate the document (format_version, required sections, version warning); read `planned_values` and `child_modules` recursively; skip delete-only resources; apply `sourceLabel` and `lineIndex`
    - _Requirements: 1.2, 1.6, 1.12, 2.1, 2.2, 2.5, 2.7, 2.8_
  - [x] 4.2 Overlay `after_unknown` as Unknown and `sensitive_values` as Redacted; resolve `configuration` references (attribute and resource forms, nested blocks, indexes) into `refs`; read the provider region only
    - _Requirements: 2.3, 2.4, 2.6_
  - [x] 4.3 Unit tests with small hand-made plans: unknown handling, redaction, reference forms, nested `ingress`/`network_configuration`/`default_action`, delete-only, malformed and empty input
    - _Requirements: 9.11_
  - [x] 4.4 Test that every committed `plan.json` loads without errors and that no `sensitive_values` leaf appears in the RawResources
    - _Requirements: 2.9, 9.16_

- [x] 5. AWS tables and ARN synthesis
  - [x] 5.1 `aws/type-map.ts` (core types for the houses: `aws_instance`, `aws_security_group`, `aws_lb` + listener + target group, `aws_api_gateway_rest_api` + resource/method/integration, `aws_lambda_function`, `aws_lambda_function_url`, `aws_iam_role`, `aws_iam_role_policy`, `aws_iam_instance_profile`, `aws_iam_openid_connect_provider`, `aws_s3_bucket`, `aws_db_instance`, `aws_dynamodb_table`, `aws_secretsmanager_secret` + version, `aws_cloudtrail`, `aws_bedrockagent_agent`, `aws_ecs_service` + task definition; context-only types skipped silently)
    - _Requirements: 4.1, 4.2, 4.6_
  - [x] 5.2 `aws/facts.ts` (finding ids) and `aws/action-classes.ts` (read probes, pass-role create probes, invoke probes)
    - _Requirements: 4.5, 6.2_
  - [x] 5.3 `aws/arn.ts`: `resolveArn` (planned `arn` first, else synthesized), account and region detection, ARN shapes and `stem`s from `iac-parsing.md`, and `exactArnWarnings`; tests for each shape, the none/single/several account cases, a known planned `arn` with an exact-ARN policy (edge, no warning), an Unknown `arn` with an exact ARN containing a generated id (one warning naming statement and resource), and a wildcard pattern (no warning)
    - _Requirements: 6.12, 6.13, 9.15_

- [x] 6. Mapper (`aws/mapper.ts`)
  - [x] 6.1 Map nodes (type, subtype, name, tags, exposure), fold satellites (API Gateway parts, LB listener and target group, ECS task definition with tag merge, secret version), parse policies, add findings and `unknown:<attr>`; skip unsupported types with one warning per type and a `skipped` summary
    - _Requirements: 4.1–4.8_
  - [x] 6.2 Unit tests: one minimal example per core type, folding, tag merge, findings, unknown attributes, context types silent, unsupported types warned once
    - _Requirements: 9.11_

- [x] 7. Trust policy evaluation (`iam/trust.ts`)
  - `trustAdmits` and `publicAssume` (principal `*`, wildcard OIDC `sub`, `:aud` satisfiable, other conditions give `conditional`); tests including the possessed-lab `ci_deploy` trust and the asylum lambda service trust
    - _Requirements: 6.2 (assume, pass-role), 6.4_

- [x] 8. Linker (`aws/linker.ts`), core derivations only
  - [x] 8.1 Indexes and `runs-as` (EC2 via instance profile and role, Lambda, Bedrock agent, ECS via task definition), with `runsAsWeight` for EC2
    - _Requirements: 6.1, 6.2_
  - [x] 8.2 Identity policy attachment (`aws_iam_role_policy.role` refs) and `read` edges via `allows` with resolved ARNs; `allow` gives `certain`, `unknown` gives `conditional`, `deny` gives no edge; probe `rds-db:connect` only when `iam_database_authentication_enabled` is a known true (Unknown adds `unknown:iam_database_authentication_enabled`); surface `exactArnWarnings`
    - _Requirements: 6.2, 6.3, 6.12, 6.13, 6.14, 11.4_
  - [x] 8.3 `pass-role` (PassRole + target trust service + create probe, no self edge), `assume` (identity allow + trust admits), `invoke` (identity to Lambda/agent)
    - _Requirements: 6.2_
  - [x] 8.4 Entry derivations: Lambda function URL (`invoke` to the function; `fromInternet invoke` when `NONE`), API Gateway (`fromInternet invoke` for `authorization = NONE`), API integration to agent (`prompt`), LB exposure and LB to service `network`, EC2 exposure, OIDC `fromInternet assume`
    - _Requirements: 6.2, 6.4, 6.5, 6.7_
  - [x] 8.5 `credential` from secret to RDS instance by rules (a), (b), (c); finding `rds:managed-master-secret` when no secret exists; never read or emit the value
    - _Requirements: 6.2_
  - [x] 8.6 Missing targets produce warnings, Unknown exposure produces `unknown:<attr>` and no `fromInternet`; output sorted deterministically
    - _Requirements: 6.6, 6.7, 6.8_
  - [x] 8.7 Unit tests for each derivation, positive and negative (including a conditional policy giving `conditional`, a Deny removing an edge, and a missing target warning); the asylum admin role has no direct `read` edge to `aws_db_instance.customers` while the secret has a `credential` edge to it; an RDS instance with IAM database authentication on and `rds-db:connect` allowed gets a `read` edge
    - _Requirements: 9.11, 9.15_

- [x] 9. `mapAndLink` and `terraformPlanSource`
  - [x] 9.1 `map-and-link.ts` and the `terraformPlanSource` wiring (loader + `mapAndLink`, catch-all that maps an unexpected exception to one error Diagnostic); export through `src/index.ts`
    - _Requirements: 1.1, 1.3, 1.4, 7.1, 7.2, 10.2_
  - [x] 9.2 Test that hand-made `RawResource[]` give the same NormalizedResources as the equivalent plan, apart from `source`
    - _Requirements: 7.3_

- [x] 10. Haunted-house fixture tests (the proof for the core path)
  - [x] 10.0 Prerequisite (a `haunted-houses` change, approved and done): update `asylum/expected.json`, `asylum/README.md` counts and story, and the asylum section of `.kiro/specs/haunted-houses/design.md` for the RDS probe rule (P1 `admin -read-> db` is removed; see the proposed key in `design.md`, Risks). The `plan.json` and `main.tf` do not change.
    - _Requirements: 6.14, 9.14_
  - [x] 10.1 For `manor`, `asylum` and `possessed-lab`: parse `plan.json`, run `buildGraph` in strict mode without errors, and assert every consecutive node pair of every `expected.json` attack path exists with the listed kind, default weight (IMDSv1 `runs-as` = 1) and `confidence: 'certain'`; assert entry points equal the nodes with an incoming `internet` edge
    - _Requirements: 6.9, 9.14_
  - [x] 10.2 Snapshot the built graph per house; assert no secret value (for example `EXAMPLE-NOT-A-REAL-PASSWORD`) appears in the serialized output
    - _Requirements: 9.12, 9.16_
  - [x] 10.3 Robustness properties: arbitrary strings, JSON and mutated plans never throw and return `resources` and `errors`; output validates against `NormalizedResourceSchema` and relationship targets exist; parsing is order-independent; a 500-resource generated plan parses and links in under 1 second
    - _Requirements: 8.1, 8.5, 9.2, 9.9, 9.10_

- [x] 11. Checkpoint
  - Added during task 10: the sensitivity rule of `graph-model.md` was not implemented anywhere (the builder only defaults to 0). It now lives in `graph/sensitivity.ts` (`defaultSensitivity`, `CROWN_JEWEL_THRESHOLD`) and the mapper applies it; `houses.test.ts` derives the crown jewels from it and checks them against every answer key.
  - Run `npm run test:engine`, `npm run lint` and `npm run secret-scan`; confirm `src/parsers` has no Node-only imports and no Halloween names, `evaluate.ts` and the linker do not import `actions.ts`, and exports go through `src/index.ts` only
    - _Requirements: 10.2–10.4, 5A.5_

## Optional tasks (not needed by the three haunted houses)

- [ ]* 12. IAM JSON loader (`iam.ts`) _Deferred: no input other than a Terraform plan was needed by the houses or the demo; the other formats were not built._
  - [ ]* 12.1 Standalone policy documents and `get-account-authorization-details` (users, groups with membership, roles, managed policies at `DefaultVersionId`, instance profiles, trust policies) _Deferred (see task 12)._
    - _Requirements: 3.1–3.8_
  - [ ]* 12.2 Tests, including the never-throws property for this parser _Deferred (see task 12)._
    - _Requirements: 9.2, 9.11_

- [ ]* 13. Format routing: `detectFormat` and `parseAny` with a data-driven routing table and `mergeSources` _Deferred: no input other than a Terraform plan was needed by the houses or the demo; the other formats were not built._
  - _Requirements: 1.7, 1.8, 7.4, 9.3_

- [ ]* 14. Bundled action list (display only): `iam/actions.ts` with the 23 services, `matchingKnownActions`, `isKnownService`, generator script and header comment; test that the escalation action names exist and that `allows` is identical with an empty list _Deferred: the list is display-only and nothing in the product shows it._
  - _Requirements: 5A.1–5A.5_

- [x]* 15. `write` edges (wait for the `attack-paths` rule that collapses parallel read/write edges by node sequence): write probes per subtype and linker derivation
  - _Requirements: 6.2, 6.11_

- [ ]* 16. Lambda function URL `prompt` variant: URL entry gets `prompt` to the agent its function's role can invoke _Deferred: the API Gateway to agent `prompt` edge exists (linker); the Lambda URL variant was not needed by a house._
  - _Requirements: 6.2_

- [ ]* 17. Literal-key `credential` edges from environment variables and user data (never emitting the value) _Deferred: no house stores a literal key in an environment variable or user data._
  - _Requirements: 6.2, 6.11_

- [ ]* 18. Extra resource types and shapes _Partly done, see the sub-tasks. Remaining: 18.1, groups and exclusive attachments (18.2), KMS keys (18.4)._
  - [ ]* 18.1 `aws_apigatewayv2_*` (api, stage, route, integration, authorizer) and the `aws_alb` alias _Deferred: no house uses API Gateway v2._ _Deferred: no house uses API Gateway v2._
    - _Requirements: 4.1_
  - [x]* 18.2 Managed policy attachments (`aws_iam_policy`, `aws_iam_*_policy_attachment`), IAM users and groups, `aws_iam_user_policy`
    - Pulled into the core path by the blast-radius work (core part done): `aws_iam_policy` (policy node, subtype `managed`), `aws_iam_role_policy_attachment` and `aws_iam_user_policy_attachment` (satellites), `aws_iam_user` (identity, subtype `user`, same read / pass-role / assume derivations as a role), and the bundled AWS managed policy table `parsers/iam/aws-managed.ts` (10 policies). Still open: IAM groups and group attachments, `aws_iam_user_policy` (inline user policies), `aws_iam_role_policy_attachments_exclusive` and similar exclusive resources.
    - _Requirements: 4.1_
  - [x]* 18.3 S3 policy, public access block, ACL and ownership controls, with S3 public `fromInternet read` _Done by the attack-paths and remediation work: `aws_s3_bucket_policy`, `aws_s3_bucket_public_access_block` and `aws_s3_bucket_acl` are folded into the bucket and give the public `read` edge. Ownership controls are not mapped (deferred)._
    - _Requirements: 4.1, 6.4_
  - [ ]* 18.4 `aws_kms_key`, `aws_guardduty_detector`, `aws_flow_log` mapping _Partly done by detection-coverage: `aws_guardduty_detector` and `aws_flow_log` are logging nodes. `aws_kms_key` is not a node (deferred)._
    - _Requirements: 4.1_
  - [x]* 18.5 `aws_security_group_rule` and `aws_vpc_security_group_*_rule` satellites _Done by the remediation work: world-open rules in `aws_security_group_rule` and `aws_vpc_security_group_ingress_rule` feed the exposure findings and the `sg-restrict-cidr` generator._
    - _Requirements: 4.1, 4.2_
