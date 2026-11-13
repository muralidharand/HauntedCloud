# Requirements Document

## Introduction

The `iac-parsers` feature turns infrastructure files into the `NormalizedResource` objects consumed by the `GraphBuilder` from the `security-graph` spec. This spec covers two input formats: Terraform plan JSON (output of `terraform show -json plan.out`, most accurate) and IAM JSON (standalone policy documents and the output of `aws iam get-account-authorization-details`). Raw Terraform HCL and CloudFormation are deferred to a later spec. The design keeps the `ResourceSource` interface and a provider-neutral `RawResource` stage ready for them, so that a future loader only has to produce `RawResource[]`.

Parsing is a pipeline: format loader -> `RawResource` -> AWS mapper -> `NormalizedResource` -> linker (cross-resource relationships). Shared conventions (addresses, source references, unknown values, diagnostics, the IAM statement shape, the `allows` semantics, the bundled action list) are defined in `.kiro/steering/iac-parsing.md`. This spec refers to them and does not restate them.

IAM policies are kept as patterns. Wildcards are never expanded for analysis. The engine answers permission questions with `allows(statements, action, resource)`, which returns `allow`, `deny` or `unknown`.

Delivery order: task 1 adds edge `confidence` to `security-graph` (Requirement 11). Then the core path needed by the three haunted houses ships first (plan loader, mapper, policy parsing, `allows`, linker for the house resources). Everything else is marked optional in `tasks.md` (Requirement 6.11).

Scope: the two loaders, the AWS mapper for the MVP resource types, IAM statement parsing and `allows`, a small bundled action list for display, a linker that derives relationships and internet exposure, diagnostics, and tests.

Non-goals: HCL and CloudFormation parsing (deferred), analyses (entry points, paths, blast radius, choke points, escalation, scoring), security rules, remediation, any UI, any file or network access, live AWS reading, providers other than AWS, permission boundaries, SCPs, session policies and resource-policy evaluation, and condition evaluation (conditions make a result `unknown` in this spec).

Constraints: code in `packages/engine/src` runs in the browser and Node with no `fs`, `child_process` or other Node-only APIs. Parsers receive strings or parsed objects, never paths. The engine imports nothing from `apps/*`. Engine code uses plain security terms. Per `safety.md`, input is processed in memory and never stored, and nothing here writes to a cloud account. See `.kiro/steering/tech.md`.

## Glossary

- **Parser**: a `ResourceSource` implementation for one input format (ids `terraform-plan` and `iam-json`).
- **RawResource**: a provider-neutral record `{ address, awsType, attributes, source }`, where `attributes` is a tree of JSON values and Unknown sentinels.
- **Unknown**: the sentinel `{ unknown: true, ref }` for a value that cannot be resolved from the input.
- **Mapper**: the component that turns a RawResource of a supported AWS type into a NormalizedResource (node type, subtype, tags, exposure, sensitivity, findings).
- **Linker**: the component that looks at the whole resource set and adds relationships and `fromInternet` entries.
- **PolicyStatement**: one IAM statement kept as patterns, as defined in `iac-parsing.md`.
- **Statement Set**: a list of PolicyStatements that apply to one identity.
- **Allows**: the function `allows(statementSet, action, resource) -> 'allow' | 'deny' | 'unknown'`.
- **Action List**: the bundled static list of IAM actions, used only for display and the future "unused permissions" feature.
- **Probe Action**: a concrete action name (for example `s3:GetObject`) that the linker passes to `allows` to decide whether an edge exists.
- **Supported Types**: the AWS resource types in Requirement 4.
- **Diagnostic**: a `SourceError` with severity `error` or `warning`.

## Requirements

### Requirement 1: Parser contract

**User Story:** As a CLI or web developer, I want every input format behind the same interface, so that I can feed any file to the engine the same way.

#### Acceptance Criteria

1. THE Engine SHALL provide the parsers `terraformPlanSource` and `iamJsonSource`, each implementing `ResourceSource` with the ids `terraform-plan` and `iam-json`.
2. EACH parser SHALL accept `{ files: { name: string; content: string | object }[] }` (a JSON string or an already-parsed JSON value), plus optional `sourceLabel` (address prefix).
3. EACH parser SHALL return `{ resources, errors }` and SHALL NOT throw for any string or JSON input, including empty, truncated, binary-looking or deeply nested input. Malformed input yields an `error` Diagnostic with the file name.
4. EACH parser SHALL return resources and errors in a deterministic order (resources sorted by `address` using code-unit comparison; errors sorted by file, message).
5. EACH parser SHALL use no Node-only APIs and no network.
6. EACH parser SHALL apply `sourceLabel` as the address prefix `<label>/` to every address and to every relationship target it produces.
7. THE Engine SHALL provide `detectFormat(name, content)` returning `terraform-plan`, `iam-json` or `unknown`, based on content shape, and `parseAny(files, options)` that routes each file to its parser and merges the results with `mergeSources`.
8. THE `parseAny` routing table SHALL be data (a list of `{ id, detect, source }` entries), so that a later spec adds HCL and CloudFormation by adding entries and not by changing `parseAny`.
9. THE Engine SHALL extend `SourceError` with an optional `severity` (`'error' | 'warning'`, default `'error'`) as defined in `iac-parsing.md`, without changing existing fields.
10. WHEN one file in a multi-file input fails, THE parser SHALL still return the resources from the files that parsed.
11. THE parsers SHALL enforce input limits (default: 20 MB per file, exported as `MAX_FILE_BYTES` from `limits.ts` and `@hauntedcloud/engine` so the web app reads the same value; nesting depth 100) and, when exceeded, return an `error` Diagnostic instead of processing the file.
12. THE `terraformPlanSource` SHALL accept an optional `lineIndex` (`address -> { file, line }`); WHEN it is supplied and contains a resource's address, THE parser SHALL use it as that resource's `source`.

### Requirement 2: Terraform plan JSON parser

**User Story:** As a cloud engineer, I want to feed `terraform show -json` output, so that I get the most accurate model of what will be deployed.

#### Acceptance Criteria

1. THE `terraformPlanSource` SHALL read resources from `planned_values` (including nested `child_modules`), and SHALL use `resource_changes` to drop resources whose only action is `delete` and to read `after_unknown` and `after_sensitive`.
2. THE parser SHALL use the Terraform address as the resource address (including `module.` prefixes and `[index]` or `["key"]` suffixes), as defined in `iac-parsing.md`.
3. THE parser SHALL convert every attribute marked in `after_unknown` into an Unknown, and SHALL replace every value flagged in `sensitive_values` / `after_sensitive` by `{ redacted: true }` while building the RawResource, so that a secret value (for example `aws_db_instance.password` or `aws_secretsmanager_secret_version.secret_string`) never reaches the Mapper, a finding, an evidence string or a Diagnostic.
4. THE parser SHALL use `configuration` expressions (`references`) to recover references between resources, so that relationships can be linked even when the planned value is absent or unknown, as described in "Plan JSON facts" in `iac-parsing.md`. THE parser SHALL resolve a reference list to a resource address (the attribute form `aws_iam_role.fn.arn` and the resource form `aws_iam_role.fn` give the same address), SHALL read references anywhere under an expression tree including nested blocks (for example `ingress`, `network_configuration`, `default_action`), and SHALL keep references to anything else (variables, data sources, module outputs) as Unknown.
5. THE parser SHALL set `source.file` to the plan file name and `source.line` to `0`.
6. THE parser SHALL take IAM policies from the `policy` and `assume_role_policy` attributes of the policy-bearing resources. These are already resolved JSON strings in `planned_values` in all three committed plans (verified: the fixtures contain no data sources, no `prior_state` and no modules, and use `jsonencode` for policies). WHEN such an attribute is marked in `after_unknown`, THE parser SHALL treat it as an Unknown policy (Requirement 5.15). Data sources (`mode: "data"`) SHALL be ignored with one `warning` per type; reading `aws_iam_policy_document` from `prior_state` is out of scope. `child_modules` SHALL be read recursively (no committed fixture uses them).
7. WHEN the document lacks `format_version` or has none of `planned_values`, `resource_changes` or `configuration`, THE parser SHALL return an `error` Diagnostic and no resources.
8. WHEN `format_version` has a major version greater than the supported one, THE parser SHALL return a `warning` naming the version and still try to parse.
9. THE parser SHALL parse every committed `fixtures/haunted-houses/*/plan.json` without errors.

### Requirement 3: IAM JSON parser

**User Story:** As a security engineer, I want to feed IAM policy documents and account authorization details, so that I can analyze IAM without any IaC.

#### Acceptance Criteria

1. THE `iamJsonSource` SHALL accept a standalone policy document (`{ Version, Statement }`) and SHALL produce one `policy` resource `aws_iam_policy.<label>` holding its PolicyStatements.
2. THE parser SHALL accept `aws iam get-account-authorization-details` output (`UserDetailList`, `GroupDetailList`, `RoleDetailList`, `Policies`) and produce `aws_iam_user`, `aws_iam_role`, `aws_iam_policy` and `aws_iam_instance_profile` resources, with inline policies, attached managed policies, trust policies (`AssumeRolePolicyDocument`) and instance profile links.
3. THE parser SHALL URL-decode policy documents delivered as encoded strings, and SHALL accept `Statement` as an object or an array, and `Action`, `NotAction`, `Resource`, `NotResource` and `Principal` as a string, an array or an object.
4. THE parser SHALL treat group membership as follows: for each user in a group, THE group's attached and inline policies SHALL be part of the user's Statement Set.
5. THE parser SHALL use the `DefaultVersionId` version of each managed policy in `Policies` and ignore other versions.
6. THE parser SHALL set `source.file` to the input file name and `source.line` to `0`.
7. WHEN a document is neither a policy nor authorization details, THE parser SHALL return an `error` Diagnostic.
8. WHEN a statement is malformed (missing `Effect`, an unknown `Effect`, neither `Action` nor `NotAction`, both `Action` and `NotAction`), THE parser SHALL drop only that statement, report an `error` naming it, and keep the other statements. THE parser SHALL NOT silently drop a `Deny` statement without reporting it.

### Requirement 4: Supported AWS resource types and node mapping

**User Story:** As a rule author, I want each supported AWS type mapped to the graph vocabulary in one place, so that rules and analyses see consistent nodes.

#### Acceptance Criteria

1. THE Mapper SHALL map the Supported Types as follows, with the table defined only in `packages/engine/src/parsers/aws/type-map.ts`:

| AWS type | node `type` | `subtype` |
| --- | --- | --- |
| `aws_instance` | `compute` | `ec2` |
| `aws_security_group`, `aws_security_group_rule`, `aws_vpc_security_group_ingress_rule`, `aws_vpc_security_group_egress_rule` | none: folded into network relationships (see 4.2) | n/a |
| `aws_lb`, `aws_alb` | `entry` | `load-balancer` |
| `aws_api_gateway_rest_api` (with `_stage`, `_method`, `_integration`, `_resource`), `aws_apigatewayv2_api` (with `_stage`, `_route`, `_integration`, `_authorizer`) | `entry` | `api-gateway` |
| `aws_lambda_function` | `compute` | `lambda` |
| `aws_lambda_function_url` | `entry` | `lambda-url` |
| `aws_iam_role` | `identity` | `role` |
| `aws_iam_user` | `identity` | `user` |
| `aws_iam_instance_profile` | `identity` | `instance-profile` |
| `aws_iam_policy` | `policy` | `managed` |
| `aws_iam_role_policy`, `aws_iam_user_policy` | `policy` | `inline` |
| `aws_iam_role_policy_attachment`, `aws_iam_policy_attachment`, `aws_iam_user_policy_attachment` | none: relationship only | n/a |
| `aws_s3_bucket` (with `_policy`, `_public_access_block`, `_acl`, `_ownership_controls`) | `data` | `s3` |
| `aws_db_instance` | `data` | `rds` |
| `aws_secretsmanager_secret` (with `_version`, `_policy`) | `secret` | `secrets-manager` |
| `aws_kms_key` | `secret` | `kms-key` |
| `aws_cloudtrail` | `logging` | `cloudtrail` |
| `aws_guardduty_detector` | `logging` | `guardduty` |
| `aws_flow_log` | `logging` | `flow-log` |
| `aws_bedrockagent_agent` | `ai` | `bedrock-agent` |
| `aws_ecs_service` (with `aws_ecs_task_definition`) | `compute` | `ecs-service` |
| `aws_dynamodb_table` | `data` | `dynamodb` |
| `aws_iam_openid_connect_provider` | `identity` | `oidc-provider` |

Types added after checking the committed plans: the `possessed-lab` house needs `aws_ecs_service`, `aws_ecs_task_definition`, `aws_dynamodb_table`, `aws_iam_openid_connect_provider`, `aws_lb_target_group` and `aws_lb_listener`; none of them was in the first type list.

2. THE Mapper SHALL fold satellite resources (security group rules, S3 policy / public access block / ACL / ownership controls, Secrets Manager versions and policies, API Gateway stages, methods, routes and integrations, policy attachments) into the main resource's NormalizedResource or into relationships, and SHALL NOT create a node for them, except for inline and managed IAM policies, which are `policy` nodes. Security groups create no node; the Linker reads them to derive `network` relationships and `fromInternet`.
3. THE Mapper SHALL build the API Gateway node from the API plus its resources, methods, integrations and (when present) stages, the load balancer node from `aws_lb` plus its listeners and target groups (`aws_lb_listener`, `aws_lb_target_group`, `aws_lb_target_group_attachment`), and the ECS service node from `aws_ecs_service` plus its task definition (its `task_role_arn` gives the `runs-as` target, and the task definition's `tags` are merged into the service node's `tags`, service tags winning), as one node each. Context-only types (`aws_vpc`, `aws_subnet`, `aws_internet_gateway`, `aws_ecs_cluster`, route tables) SHALL be skipped silently, counted in the `skipped` summary, and SHALL NOT produce warnings.
4. THE Mapper SHALL set `tags` from the resource's `tags` (or `tags_all`), `name` from the `Name` tag, `name` attribute or address (in that order), and SHALL set `sensitivity` with `defaultSensitivity(type, tags)` from `packages/engine/src/graph/sensitivity.ts`, the single code definition of the "Sensitivity rule" in `graph-model.md` (`data` nodes with a `pii`, `customer` or `secret` tag word get 0.9, every `secret` node gets 0.9, tags on other node types set nothing). THE GraphBuilder does not apply this rule (it only defaults an unset sensitivity to 0), so every source SHALL call `defaultSensitivity` itself. A value of 0 is left unset. No tag convention for declaring a higher value exists, so none is implemented.
5. THE Mapper SHALL record security-relevant facts on the NormalizedResource as `findings` strings with ids listed in one module, `parsers/aws/facts.ts`, for example `s3:public-acl`, `s3:no-public-access-block`, `ec2:imdsv1`, `rds:publicly-accessible`, `rds:unencrypted`, `lambda:url-auth-none`, `unknown:<attribute>`.
6. WHEN a resource type is not Supported, THE parser SHALL skip it with one `warning` per type, and SHALL count skipped resources in a `skipped` summary available to the caller.
7. THE Mapper SHALL set `exposure` only from facts visible on that single resource (for example a public IP or `internet_facing = true`), and SHALL NOT compute reachability; the `fromInternet` entries and network relationships come from the Linker (Requirement 6).
8. THE Mapper SHALL accept `RawResource[]` directly, independent of any loader, so that a future loader needs no mapper changes.

### Requirement 5: IAM statements and `allows`

**User Story:** As a rule author, I want policies kept as written and one function that answers "is this action allowed on this resource", so that wildcards, `NotAction` and Deny are handled correctly whatever the size of the action list.

#### Acceptance Criteria

1. THE Engine SHALL provide `parsePolicyDocument(doc, source)` returning `{ statements: PolicyStatement[], errors }` for the shape in `iac-parsing.md`, and SHALL never throw.
2. THE function SHALL keep `Action`, `NotAction`, `Resource` and `NotResource` as the patterns written (it SHALL NOT expand wildcards), normalize string/array/object forms, sort and de-duplicate pattern lists and condition values, and keep `Deny` statements.
3. THE Engine SHALL provide `allows(statementSet, action, resource)` returning `'allow' | 'deny' | 'unknown'`, with `resource` a concrete ARN string or `'*'`.
4. THE function SHALL match patterns with `*` (any run of characters, including none) and `?` (exactly one character), SHALL treat action matching as case-insensitive and resource matching as case-sensitive, and SHALL treat all other characters literally (no regular expression characters in a pattern may change meaning).
5. THE function SHALL decide in the order defined in `iac-parsing.md`: a matching unconditional Deny gives `deny`; no matching Allow gives `deny`; a conditional or `maybe` Deny gives `unknown`; a matching unconditional Allow gives `allow`; otherwise `unknown`.
6. WHEN a statement has any non-empty `Condition`, THE function SHALL treat it as conditional: a conditional Allow SHALL never produce `allow`, and a conditional Deny SHALL never produce `deny` (it produces `unknown` when an Allow also matches).
7. WHEN a matching pattern contains a policy variable (`${...}`), THE function SHALL treat that statement as `maybe` (same effect as a condition).
8. WHEN a statement uses `NotAction` or `NotResource`, THE function SHALL invert the pattern match for that part; `maybe` SHALL stay `maybe`.
9. THE function SHALL give a correct answer for any action string, including actions that are not in the Action List, services that are not in the Action List, and `Action: "*"`. It SHALL NOT import or read the Action List.
10. THE function SHALL be pure and deterministic: the result SHALL NOT depend on statement order.
11. THE function SHALL treat a malformed input (a statement set that is not an array, a non-string action, a resource that is not a string) as `unknown` and SHALL NOT throw.
12. THE Engine SHALL document that `allows` evaluates identity-based statements only and does not model permission boundaries, SCPs, session policies or resource policies.
13. THE Engine SHALL provide `serializePolicy(statements)` returning a valid IAM policy document (`Version: "2012-10-17"`) that preserves effect, patterns, NOT forms, conditions and principals.
14. Policy `Version` values other than `2012-10-17` and `2008-10-17` SHALL produce a `warning`.
15. A policy delivered as an Unknown value (for example `jsonencode` of an unresolved variable) SHALL produce a `warning` and the finding `unknown:policy`, and SHALL NOT produce statements guessed from other text.

### Requirement 5A: Bundled action list (display only)

**User Story:** As a UI developer, I want a small list of known IAM actions, so that I can show what a pattern like `s3:Get*` covers and later show unused permissions, without the list ever deciding access.

#### Acceptance Criteria

1. THE Engine SHALL bundle an Action List in `packages/engine/src/parsers/iam/actions.ts` covering these services: `iam`, `sts`, `s3`, `ec2`, `lambda`, `rds`, `secretsmanager`, `ssm`, `kms`, `dynamodb`, `ecs`, `ecr`, `eks`, `bedrock`, `sagemaker`, `apigateway`, `execute-api`, `logs`, `cloudtrail`, `guardduty`, `sns`, `sqs`, `events`.
2. THE Action List SHALL be static data in the source tree (no network, no file reading), SHALL record its source and generation date in a header comment, and SHALL be regenerated by a documented script that is not part of the runtime.
3. THE Engine SHALL provide `matchingKnownActions(pattern)` returning the Action List entries matched by a pattern (same matching rules as `allows`), and `isKnownService(prefix)`, for display only.
4. THE Action List SHALL contain, at minimum, every action named in `security-rules.md` under "IAM privilege escalation patterns", spelled as in the AWS Service Authorization Reference: `iam:PassRole`, `iam:CreatePolicyVersion`, `iam:SetDefaultPolicyVersion`, `iam:AttachUserPolicy`, `iam:AttachRolePolicy`, `iam:PutUserPolicy`, `iam:PutRolePolicy`, `iam:CreateAccessKey`, `iam:UpdateAssumeRolePolicy`, `lambda:CreateFunction`, `lambda:UpdateFunctionConfiguration`, `lambda:InvokeFunction`, `ec2:RunInstances`, `sts:AssumeRole`. These names were verified against the AWS Service Authorization Reference on 2026-11-12.
5. A test SHALL assert that no module under `src/parsers` other than the display helpers imports `actions.ts`, and that `allows` returns the same answers when the Action List is empty.

### Requirement 6: Linker and relationship derivation

**User Story:** As a graph consumer, I want the parsers to hand over finished relationships, so that the GraphBuilder can build the graph without knowing AWS.

#### Acceptance Criteria

1. THE Linker SHALL run once over the full resource set of a parser call and SHALL use the edge helpers in `packages/engine/src/graph/edges/*` for every relationship; it SHALL NOT hard-code weights.
2. THE Linker SHALL derive these relationships, each with `evidence` naming the file, the line and a short statement:
   - `runs-as`: compute (EC2 via instance profile -> role, Lambda via `role`, ECS service via its task definition's `task_role_arn`, Bedrock agent via `agent_resource_role_arn`) to its identity. The weight SHALL come from `runsAsWeight` for EC2 using `metadata_options.http_tokens` (`optional` = IMDSv1 enabled, `required` = IMDSv2 required, absent or Unknown = unknown).
   - `assume`: identity A to identity B when A's identity policies allow `sts:AssumeRole` on B's ARN AND B's trust policy admits A (A's ARN, the account root, or `*`), evaluated as defined in "Trust policies" in `iac-parsing.md`.
   - `read`: identity to data/secret, when `allows(statementSet, probe, targetArn)` is `allow` or `unknown` for at least one read Probe Action of the target subtype; the probes are defined only in `parsers/aws/action-classes.ts` (for example `s3:GetObject` on `<bucket>/*`, `dynamodb:GetItem`, `secretsmanager:GetSecretValue`, `kms:Decrypt`, and `rds-db:connect` only under 6.14).
   - `write` (optional, see 6.11): identity to data/compute, by the same rule with write Probe Actions.
   - `pass-role`: identity A to role B, when `allows(A's statements, 'iam:PassRole', B's ARN)` is `allow` or `unknown`, AND B's trust policy names a service principal S, AND A can create a resource for S (`lambda.amazonaws.com` needs `lambda:CreateFunction`, `ec2.amazonaws.com` needs `ec2:RunInstances`, `ecs-tasks.amazonaws.com` needs `ecs:RunTask`; the table is in `action-classes.ts`). A role never gets a `pass-role` edge to itself.
   - `invoke`: identity to Lambda function or Bedrock agent, when `allows` is `allow` or `unknown` for `lambda:InvokeFunction` / `bedrock:InvokeAgent`; and entry node to Lambda function: a function URL to its function (`function_name` reference), and an API Gateway integration whose `uri` references a Lambda function.
   - `prompt`: entry node to `ai` node, when the entry's integration invokes a Bedrock agent: an `aws_api_gateway_integration` of the API whose `uri` expression references an `aws_bedrockagent_agent` (the reference is the link; the planned `uri` is Unknown), with `evidence.statement` naming the integration and the reference. WHERE a Lambda function URL points at a function whose role passes `allows` (`allow` or `unknown`) for `bedrock:InvokeAgent` on that agent, THE URL entry node SHALL get the same `prompt` relationship to the agent (optional, see 6.11).
   - `network`: entry or compute to compute or data, when the target's security group admits traffic from the source's security group (a source-security-group reference under `ingress`, or a CIDR containing the source), and load balancer to the compute registered in its listener's target group (`default_action.target_group_arn` -> target group -> service `load_balancer.target_group_arn`).
   - `credential`: a Secrets Manager secret to the RDS instance whose master password it holds, never reading or emitting the value:
     (a) the instance's `password` expression references an `aws_secretsmanager_secret_version`, and that version's `secret_id` references the secret; or
     (b) a secret version of the secret has a `secret_string` expression that references the instance (the version is a stored credential for it); or
     (c) another resource references the instance's `master_user_secret` (the `manage_master_user_password = true` case), and that resource is a secret.
     WHEN `manage_master_user_password` is true and no secret in the plan references `master_user_secret`, THE Mapper SHALL add the finding `rds:managed-master-secret` and the Linker SHALL emit no `credential` edge (RDS creates that secret outside Terraform, so there is no node to point from). The edge target is a `data` node, as in `haunted-houses/design.md`.
   - `credential` from a node whose environment variable or user data holds a literal key (optional, see 6.11).
3. WHEN `allows` returns `unknown` for a probe, THE Linker SHALL still emit the edge (an attacker may satisfy the condition) with `confidence: 'conditional'` (Requirement 11) and the condition text in `evidence.statement`, and no prefix. WHEN `allows` returns `allow`, THE edge SHALL have `confidence: 'certain'`. WHEN it returns `deny`, THE Linker SHALL emit no edge.
4. THE Linker SHALL declare `fromInternet` entries only for: a security group ingress from `0.0.0.0/0` or `::/0` on an instance or load balancer reachable through it, where an `aws_lb` is not `internal` (kind `network`); a Lambda function URL with `authorization_type = NONE` (kind `invoke`); an API Gateway method with `authorization = "NONE"` and no authorizer, whose `rest_api_id` references the API node (kind `invoke`, to the API entry node); an S3 bucket with public ACL or a policy with `Principal: *` and no condition, and without an effective public access block (kind `read`, optional, see 6.11); a role whose trust policy has `Principal: *` or a federated OIDC principal with a wildcard `sub`, as defined in "Trust policies" in `iac-parsing.md` (kind `assume`, to the role). THE Linker SHALL NOT declare `fromInternet` for a Bedrock agent behind a gateway: the AI path is `internet -> API Gateway (invoke) -> agent (prompt)`. A direct `fromInternet` of kind `prompt` is declared only for a resource that exposes the agent publicly with no gateway; no Supported Type does, so the MVP declares none.
5. EACH `fromInternet` entry SHALL carry evidence naming the offending attribute or statement (for example the CIDR or the wildcard `sub`), and SHALL NOT model non-network exposure as `network`.
6. THE Linker SHALL not emit a relationship whose target is Unknown or not in the resource set; it SHALL report a `warning` naming the source resource and the missing reference.
7. WHEN an attribute needed to prove exposure is Unknown (for example an unresolved CIDR), THE Linker SHALL NOT declare the exposure and SHALL add the finding `unknown:<attribute>` to the resource.
8. THE Linker SHALL be a pure function of the resource set: the same resources in any order yield identical relationships in identical order.
9. THE combined output of the plan parser for each haunted house SHALL pass `buildGraph` in strict mode without errors. Until the analysis specs exist, a snapshot of the built graph per fixture SHALL be committed; afterwards it SHALL agree with the `expected.json` answer keys.
10. THE Linker SHALL accept `RawResource`-derived NormalizedResources only and SHALL NOT depend on the input format.
11. THE following derivations are NOT needed by the three haunted houses and are delivered after the core path: `write` edges, the Lambda-URL `prompt` variant, literal-key `credential` edges (environment variables and user data), S3 public exposure (`fromInternet` `read`), managed policy attachments, IAM users and groups, `aws_apigatewayv2_*`, the `aws_alb` alias, KMS, GuardDuty and flow-log mapping, and the IAM JSON parser. `write` edges in particular need a rule from the `attack-paths` spec first: an identity with `s3:*` on `*` gets both a `read` and a `write` edge to the same bucket, and the answer keys list only `read`.
12. THE Linker SHALL resolve the ARN of each resource for `allows` calls with `parsers/aws/arn.ts`: use the planned `arn` value when it is present, a string and not Unknown (resources that already exist in state have real ARNs in the plan), and synthesize an ARN (rules in "ARNs for `allows` calls" in `iac-parsing.md`) only when `arn` is absent or Unknown.
13. WHEN a synthesized ARN is used and a policy statement contains an exact ARN for the same service and resource type that cannot match because of a generated id (secret suffix, agent id, key id, RDS resource id), THE Linker SHALL emit one `warning` naming the policy resource, the statement and the resource, and SHALL NOT silently emit no edge. THE warning SHALL NOT be raised when the planned `arn` was used.
14. THE Linker SHALL probe `rds-db:connect` for an RDS instance only when it has `iam_database_authentication_enabled = true`; otherwise it SHALL emit no `read` edge to the instance (an Unknown value adds the finding `unknown:iam_database_authentication_enabled`). The database is then reached through the `credential` edge from the secret that holds its password.

### Requirement 7: Extensibility for deferred formats

**User Story:** As a maintainer, I want the deferred HCL and CloudFormation loaders to need only a new loader, so that this spec does not have to change when they arrive.

#### Acceptance Criteria

1. THE Engine SHALL export the `RawResource` type and a function `mapAndLink(rawResources, options)` returning `{ resources, errors }`, which is what each loader calls after producing `RawResource[]`.
2. THE `terraformPlanSource` and `iamJsonSource` SHALL both be implemented as "loader + `mapAndLink`", with no AWS-specific logic in the loaders beyond reading their format.
3. A test SHALL build `RawResource[]` by hand for a small environment and assert that `mapAndLink` produces the same NormalizedResources as the plan parser does for the equivalent plan, apart from `source`.
4. THE `parseAny` routing table SHALL be the only place a future format is registered (Requirement 1.8).

### Requirement 8: Robustness and security of parsing

**User Story:** As a user uploading arbitrary files, I want the parser to be safe and never crash, so that a bad file cannot break the app or leak data.

#### Acceptance Criteria

1. FOR ALL string inputs and ALL JSON values, EACH parser SHALL return a result object (never throw, never hang beyond the input limits, never return `undefined`).
2. THE parsers SHALL not execute any code from the input: no `eval`, no dynamic `import`, no `new Function`.
3. THE parsers SHALL NOT include secret values in Diagnostics, findings or evidence statements: sensitive or key-like attribute values are replaced by `[redacted]`.
4. THE parsers SHALL not log to the console and SHALL not retain input after returning.
5. A 500-resource Terraform plan SHALL parse and link in under 1 second on the reference machine in Node, so that the full scan stays under the 3 second budget of `tech.md`.
6. THE pattern matcher in `allows` SHALL have worst-case time O(pattern length x input length) and no exponential backtracking, for patterns of any shape, and a test SHALL include a pathological pattern such as `*a*a*a*a*a*a*b` against a long `a` string.

### Requirement 9: Property-based and unit tests

**User Story:** As a maintainer, I want tests that prove the parsers are safe and the policy handling is correct, so that later specs can trust them.

#### Acceptance Criteria

1. THE test suite SHALL include a property test, using fast-check with at least 100 runs, that for any generated valid IAM policy, `parsePolicyDocument` then `serializePolicy` then `parsePolicyDocument` yields equal statements, AND the effective permissions are preserved: for every generated `(action, resource)` pair, `allows` gives the same answer before and after the round trip.
2. THE test suite SHALL include a property test that every parser, given arbitrary strings, arbitrary JSON values, and mutated valid inputs (truncated, characters swapped, keys removed), returns a result object with `resources` and `errors` arrays and does not throw.
3. THE test suite SHALL include a property test that `allows` with a statement set containing `{ Effect: Allow, Action: "*", Resource: "*" }` and no Deny returns `allow` for every generated action string and resource, including actions of services not in the Action List.
4. THE test suite SHALL include a property test that an explicit unconditional Deny that matches the action and resource always gives `deny`, whatever other statements (including Allows with `*`) are present and in whatever order.
5. THE test suite SHALL include a property test that adding an Allow statement never lowers the result of `allows` (order `deny < unknown < allow`); in particular an `allow` never becomes a `deny`.
6. THE test suite SHALL include a property test that a statement set whose only matching Allow has an unevaluable condition (any non-empty `Condition`) or a policy variable gives `unknown` and never `allow`.
7. THE test suite SHALL include a property test that `allows` is independent of statement order, and that pattern matching is case-insensitive for actions (an action and its upper-cased form give the same result).
8. THE test suite SHALL include a property test that the pattern matcher agrees with a reference implementation (a straightforward regular expression with escaped literals) on generated patterns and inputs.
9. THE test suite SHALL include a property test that parsing is deterministic and order-independent: the full set of files in any order gives the same resources and relationships.
10. THE test suite SHALL include a property test that every produced `NormalizedResource` validates against `NormalizedResourceSchema` and that every relationship target is an address in the same result, or the relationship is not emitted.
11. THE test suite SHALL include unit tests for: each Supported Type (one minimal plan example), each `fromInternet` rule in Requirement 6.4 (positive and negative), Unknown handling in plan JSON, authorization-details parsing with groups and default policy versions, `NotAction`/`NotResource`/Deny handling in `allows`, conditional and policy-variable statements, `*` and `?` matching, every escalation action name in Requirement 5A.4 against its natural pattern (for example `iam:Attach*`, `iam:*`, `*`), malformed statements, every Diagnostic case in Requirements 1 to 3, and Requirement 7.3.
12. THE test suite SHALL include a snapshot test per haunted house of the built graph (nodes and edges) from `plan.json`.
13. THE tests SHALL live under `packages/engine/test/parsers/` and `packages/engine/test/properties/`, and run with `npm run test:engine`.
14. THE test suite SHALL include, for each haunted house, a test that builds the graph from `plan.json` and asserts that for every consecutive node pair of every `attackPaths` entry in `expected.json`, an edge exists with the listed kind, a weight equal to the default for that kind (IMDSv1 `runs-as` = 1), and `confidence: 'certain'`, and that the entry points in `expected.json` are exactly the nodes with an incoming edge from `internet`. This needs no analysis code, only the key and the built graph.
15. THE test suite SHALL include unit tests for Requirements 6.12 to 6.14: a resource with a known planned `arn` and a policy with the exact ARN gives an edge and no warning; the same resource with an Unknown `arn` and an exact ARN containing a generated id gives a warning naming the statement and the resource; a wildcard pattern gives an edge and no warning; the asylum admin role (`*` on `*`) has NO direct `read` edge to the asylum RDS instance, while the secret has a `credential` edge to it; an instance with `iam_database_authentication_enabled = true` and `rds-db:connect` allowed gets a `read` edge.
16. THE test suite SHALL include a test that no secret value from a committed plan (any `sensitive_values` leaf, for example `EXAMPLE-NOT-A-REAL-PASSWORD`) appears anywhere in the serialized parser output.

### Requirement 10: Package setup and public API

**User Story:** As an app developer, I want parsers available through the engine's public entry point, so that apps never import deep paths.

#### Acceptance Criteria

1. THE source layout SHALL follow `structure.md`: `src/parsers/terraform-plan.ts`, `iam.ts`, plus `src/parsers/aws/` (`mapper.ts`, `type-map.ts`, `facts.ts`, `action-classes.ts`, `linker.ts`) and `src/parsers/iam/` (`policy.ts`, `evaluate.ts`, `actions.ts`).
2. THE Engine SHALL export the two parsers, `parseAny`, `detectFormat`, `mapAndLink`, `parsePolicyDocument`, `serializePolicy`, `allows`, `matchingKnownActions`, `isKnownService` and the related types only through `packages/engine/src/index.ts`.
3. THE Engine SHALL add no new runtime dependencies for this spec (JSON parsing needs none; `zod` is already present).
4. THE Engine SHALL contain no Halloween names and no `fs`/`child_process` imports in `src/parsers`; a lint rule or test SHALL enforce the no-Node-API constraint.

### Requirement 11: Prerequisite: edge `confidence` in the security graph (task 1)

**User Story:** As a rule author, I want edges that exist only under an unevaluated condition to be marked as such in a field, so that analyses can query it instead of parsing evidence text.

#### Acceptance Criteria

1. THE Engine SHALL implement the `confidence` change described in the change note of `.kiro/specs/security-graph/design.md` and in Requirements 2.3, 2.11, 2.12, 5.1, 5.5, 5.9, 7.1 and 9.6 of the `security-graph` spec, before any other task of this spec.
2. `Edge` and `NormalizedRelationship` SHALL gain optional `confidence: 'certain' | 'conditional'` (default `'certain'`); `model.ts`, the edge helpers, the builder merge rule ("`certain` if any duplicate is `certain`"), the canonical key order in `serialize.ts` (`from, to, kind, technique, weight, confidence, evidence, logged`) and the tests and snapshots SHALL be updated.
3. THE existing `security-graph` tests SHALL pass after the change, with only the example snapshot regenerated.
4. THE Linker SHALL set `confidence: 'conditional'` exactly when `allows` returned `unknown` (or a trust policy carries a condition other than the evaluated OIDC claims), and `'certain'` otherwise.
