---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/parsers/**/*.ts", "packages/engine/test/parsers/**/*.ts", "fixtures/**/*"]
---

# IaC parsing conventions (shared values)

Every parser, rule and fixture must use exactly these values. Change one only by updating this file first. Node and edge vocabulary stays in `graph-model.md`.

## Scope of sources
- Implemented: `terraform-plan` (plan JSON) only. Policy documents inside a plan are parsed by `iam/policy.ts`.
- Deferred (optional tasks of the `iac-parsers` spec, not built): `iam-json` (standalone policy documents, `get-account-authorization-details`), `terraform-hcl`, `cloudformation`. The pipeline below is built so those only add a loader.

## Pipeline
`input string/object` -> format loader -> `RawResource[]` (provider-neutral) -> AWS mapper -> `NormalizedResource[]` -> linker (cross-resource relationships) -> `ResourceSourceResult`.
- Loaders know formats. They never know security semantics.
- The AWS mapper and linker know security semantics. They never know formats, and accept `RawResource[]` directly (this is what a future HCL or CloudFormation loader will produce).
- Relationships are built with the helpers in `packages/engine/src/graph/edges/*`; weights come from `weights.ts` only.

## Addresses
- Terraform plan: the Terraform address, e.g. `aws_s3_bucket.logs`, `module.net.aws_security_group.web`, `aws_instance.web[0]`, `aws_instance.web["a"]`.
- IAM JSON (`get-account-authorization-details`): `aws_iam_role.<RoleName>`, `aws_iam_user.<UserName>`, `aws_iam_policy.<PolicyName>`, `aws_iam_instance_profile.<Name>`. A standalone policy document: `aws_iam_policy.<label>` where `label` is the caller-supplied name or `policy`.
- Optional `sourceLabel` prefix (`prod/aws_s3_bucket.logs`) is applied by the caller option, never guessed. No address may start with a Node type followed by a colon.
- The engine never silently merges two sources describing the same address (`mergeSources` reports the collision).

## Source reference (evidence)
- `source.file` is the file name the caller passed in, unchanged.
- Plan JSON and IAM JSON carry no line information: `source.line` is `0` (see "Unknown line numbers" in `graph-model.md`).
- A caller may pass a `lineIndex` (`address -> { file, line }`) so a future HCL loader can supply real lines; when present and the address is found, it replaces `source`. Without it, nothing changes.

## Plan JSON facts (verified against `fixtures/haunted-houses/*/plan.json`, Terraform format_version 1.2)
- Resources are in `planned_values.root_module.resources` (and `child_modules`, none in the fixtures). `resource_changes` has the same addresses plus `change.after_unknown` and `change.after_sensitive`.
- The fixtures contain NO data sources (`mode: "data"`), no `prior_state` and no modules. `aws_iam_policy_document` is not used: policies are `jsonencode` results.
- Policy attributes (`policy`, `assume_role_policy`) are already resolved JSON STRINGS in `planned_values` and are not in `after_unknown`. They are parsed with `parsePolicyDocument`. In `configuration` such an attribute is `{}` (no references to follow).
- Attributes computed from another resource are ABSENT from `planned_values` and marked in `after_unknown`; their origin is only in `configuration.root_module.resources[].expressions.<attr>.references`. Cases that matter: `aws_lambda_function.role`, `aws_iam_role_policy.role`, `aws_iam_instance_profile.role`, `aws_instance.iam_instance_profile` / `vpc_security_group_ids` / `subnet_id`, `aws_bedrockagent_agent.agent_resource_role_arn`, `aws_ecs_task_definition.task_role_arn`, `aws_ecs_service.network_configuration[].security_groups`, `aws_lb.security_groups`, `aws_lb_listener.default_action[].target_group_arn`, `aws_api_gateway_integration.uri` / `credentials`, `aws_lambda_function_url.function_name`, `aws_security_group.ingress` (a source security group), `aws_db_instance.password`.
- A `references` list holds both the attribute form (`aws_iam_role.fn.arn`) and the resource form (`aws_iam_role.fn`). The loader resolves to the resource address (the entry without an attribute suffix that equals a known address).
- Nested blocks appear in `expressions` as arrays of objects; references may sit anywhere under an expression tree, and the loader keeps them with their attribute path.
- Values flagged in `sensitive_values` (for example `aws_db_instance.password`, `aws_secretsmanager_secret_version.secret_string`) are replaced by `{ redacted: true }` when the loader builds the RawResource. The value never reaches the mapper, a finding, an evidence string or a Diagnostic.
- Quiet data types (`lantern-traps`): `aws_secretsmanager_random_password` is ignored with NO warning (it generates a value and has no security meaning). When a sensitive attribute is redacted and its `configuration` expression has a reference, the sentinel keeps the reference address: `{ redacted: true, ref?: string }` (never a value), so the decoy shape check can tell a generated value from a literal. A secret value that comes by reference from a quiet data source is never a leaked-secret finding.
- Data sources (`mode: "data"`), if present in other plans, are ignored with one `warning` per type; this spec does not read `aws_iam_policy_document` outputs from `prior_state`.

## Unknown values
- An unresolved value is the sentinel `{ unknown: true, ref: string }` in the RawResource attribute tree. It is never silently turned into a string, empty value, `true`/`false` or `0`.
- Plan JSON: attributes marked in `after_unknown` become the sentinel; `ref` is the first `configuration` reference when present, else the attribute path. A sentinel with a resolvable reference is a LINK (used by the linker), not a lost value.
- A relationship whose target is unknown is not emitted. A parser warning is reported instead.
- A security-relevant attribute that is unknown and has no reference never counts as "safe". The mapper adds the finding `unknown:<attribute>`.

## ARNs for `allows` calls (planned value first, synthesis second)
Policies refer to ARNs, and `allows()` needs a concrete one. `parsers/aws/arn.ts` resolves the ARN of each resource in this order:
1. The planned `arn` attribute, when it is present, a string, and not Unknown. Resources that already exist in state have real ARNs in the plan. A real ARN is never overridden.
2. Otherwise a synthesized ARN (new resources have an Unknown `arn`, as in all committed fixtures):
- Account: the single 12-digit account id found in ARN literals of the plan's policies; if none, `123456789012`; if several, the option `accountId`, else the most frequent (ties: lowest) plus a `warning`.
- Region: the resource's own `region` value, else the provider `region` constant, else `us-east-1`.
- Shapes: role `arn:aws:iam::<acct>:role<path><name>`; user `...:user<path><name>`; instance profile `...:instance-profile<path><name>`; S3 bucket `arn:aws:s3:::<bucket>` (objects `<bucket>/*`); secret `arn:aws:secretsmanager:<region>:<acct>:secret:<name>-AAAAAA` (the six-character suffix is a placeholder, so patterns ending `-*` match); Lambda `arn:aws:lambda:<region>:<acct>:function:<name>`; DynamoDB `arn:aws:dynamodb:<region>:<acct>:table/<name>`; RDS `arn:aws:rds:<region>:<acct>:db:<identifier>`; Bedrock agent `arn:aws:bedrock:<region>:<acct>:agent/AAAAAAAAAA`; KMS key `arn:aws:kms:<region>:<acct>:key/00000000-0000-0000-0000-000000000000`.
- Generated ids: the secret suffix, the Bedrock agent id, the KMS key id and the RDS `db-` resource id are placeholders in a synthesized ARN. Each synthesized ARN has a `stem` (the ARN up to the generated part, for example `arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-`).
- Warning rule: WHEN a synthesized ARN was used for resource R, AND a policy statement has a Resource entry with no `*`/`?` that starts with R's stem, is longer than the stem and differs from the synthesized ARN, THEN the linker emits one `warning` naming the policy resource address, the statement, and R's address: the exact ARN cannot be matched because the plan has no generated id, and the edge may be missing. Wildcard patterns (`partner-keys-*`) never trigger it.
- The warning is never raised when the ARN came from the plan (step 1), because then exact ARNs match.

## Internet exposure (attack-paths spec)
The linker derives internet edges and 
et: findings through parsers/aws/exposure.ts (single definition): world-open security group rules (inline blocks and standalone rule resources), publicly accessible RDS, public S3 ACL / bucket policy with the public access block, plus the earlier Lambda URL, API Gateway, OIDC and chatbot cases. Values and rules are in 
isk-scoring.md. Satellite types added: ws_security_group_rule, ws_vpc_security_group_ingress_rule, ws_s3_bucket_acl, ws_s3_bucket_policy, ws_s3_bucket_public_access_block.

## Diagnostics
- `SourceError` gains an optional `severity: 'error' | 'warning'` (default `'error'`). Malformed input and unreadable documents are `error`. Unresolved references, unsupported resource types and skipped features are `warning`.
- A parser never throws on input data. It returns whatever it could parse plus errors.
- Unsupported resource types are skipped with one `warning` per type (not per resource), and counted in a `skipped` summary. A fixed list of context-only types is skipped silently and counted separately: `aws_vpc`, `aws_subnet`, `aws_internet_gateway`, `aws_ecs_cluster`, `aws_route_table*`, `aws_route`.

## IAM statements: patterns, never expanded
A policy is kept as a list of statements whose `Action`/`NotAction`/`Resource`/`NotResource` stay as the patterns written in the source.

```
PolicyStatement = {
  sid?: string
  effect: 'Allow' | 'Deny'
  actions: string[]        // patterns as written, sorted, de-duplicated; holds the NotAction list when notAction is true
  notAction: boolean
  resources: string[]      // patterns as written, sorted, de-duplicated; holds the NotResource list when notResource is true
  notResource: boolean
  principals?: { type: 'AWS' | 'Service' | 'Federated' | '*'; values: string[] }[]   // trust and resource policies
  notPrincipal: boolean
  conditions: { operator: string; key: string; values: string[] }[]   // sorted by operator, key
  source: { file: string; line: number }
}
```
- A missing `Resource` (allowed in trust policies) is stored as an empty `resources` list and means "not applicable", never "any".
- Condition operators, keys and values are kept as written (including `ForAnyValue:` / `IfExists`), only sorted.

## `allows(statements, action, resource) -> 'allow' | 'deny' | 'unknown'`
The only function that decides whether an identity-based statement set permits something. It never reads the bundled action list.
- Matching: `*` matches any run of characters (including none), `?` exactly one. Actions are matched case-insensitively. Resources are matched case-sensitively (IAM ARN matching is case-sensitive).
- Tri-state match per statement: `match`, `no-match`, `maybe`. A statement is `maybe` when it has a pattern containing a policy variable (`${...}`) the engine cannot resolve.
- A statement with any non-empty `conditions` is conditional. The engine evaluates no conditions in the MVP, so every conditional statement counts as `maybe-applicable`. (A later spec may add evaluators; the result must stay `unknown` for any condition it cannot evaluate.)
- Order of decision:
  1. A matching unconditional `Deny` -> `deny`. Explicit Deny always wins.
  2. Otherwise, if there is no matching Allow (unconditional, conditional or `maybe`) -> `deny` (implicit deny).
  3. Otherwise, if a `maybe` or conditional Deny matches -> `unknown`.
  4. Otherwise, a matching unconditional Allow -> `allow`.
  5. Otherwise -> `unknown` (only conditional or `maybe` Allows matched).
- `NotAction` / `NotResource` invert the pattern match (`maybe` stays `maybe`).
- Result order is `deny < unknown < allow`. Adding an Allow statement never lowers the result.
- Out of scope for `allows`: permission boundaries, SCPs, session policies, resource policies and cross-account rules. Callers must not treat `allow` as proof of access across those.
- Mapping to edges: `allow` -> edge with `confidence: 'certain'`; `unknown` -> edge with `confidence: 'conditional'` (see `graph-model.md`); `deny` -> no edge. The condition text goes in `evidence.statement` without any prefix.

## Trust policies (who may assume a role)
Trust statements are evaluated by `parsers/iam/trust.ts`, not by `allows`:
- A statement counts for `assume` when it is `Allow` and an action pattern matches `sts:AssumeRole`, `sts:AssumeRoleWithWebIdentity` or `sts:AssumeRoleWithSAML` (case-insensitive, pattern match as in `allows`).
- Principal match: `AWS` value equal to the source role/user ARN, the account root of the same account, or `*`; `Service` value for compute-to-role; `Federated` for OIDC/SAML.
- Public exposure (`fromInternet`, kind `assume`): principal `*` (AWS) with no condition, or a `Federated` principal whose OIDC `:sub` condition has a wildcard owner segment (a `StringLike` value `*` or one whose part after `repo:` starts with `*`), or no `:sub` condition at all. `:aud` conditions are evaluated as satisfiable; any other condition key makes the edge `conditional`.
- Details implemented in `trust.ts` (one module, `publicAssume` / `trustAdmits` / `trustedServicePrincipals`):
  - `Principal: "*"` means `{"AWS": "*"}`: it stands for any AWS principal, never a service or an identity provider.
  - "Any AWS principal" exposure is `trustAdmits` for an outsider principal from an unrelated account: `allow` is exposed `certain`, `unknown` (a Condition, or a conditional Deny) is exposed `conditional`, `deny` is not exposed. So Allow + `NotPrincipal`, and Deny (including Deny + `NotPrincipal`), are handled by the same rules as everywhere else. `NotPrincipal` that lists `*` admits nobody.
  - Account trust: an `AWS` value equal to the principal's ARN, to its account id, or to its account's `:root` ARN matches; the root of another account does not.
  - OIDC: only providers whose ARN contains `oidc-provider/`, and only for `sts:AssumeRoleWithWebIdentity`. A `sub` condition restricts unless it is `StringLike` (or `StringLikeIfExists`) with a wildcard-owner value; `StringEquals` has no wildcards, so `repo:*` there is a literal and restricts. Negations and `ForAnyValue:`/`ForAllValues:` operators cannot be evaluated: the exposure is kept and marked `conditional`. SAML and Cognito federation are not treated as public.
  - An unconditional Deny that names the provider removes the OIDC exposure; a conditional one makes it `conditional`.

## Bundled action list
`packages/engine/src/parsers/iam/actions.ts`: static data for these services only: iam, sts, s3, ec2, lambda, rds, secretsmanager, ssm, kms, dynamodb, ecs, ecr, eks, bedrock, sagemaker, apigateway, execute-api, logs, cloudtrail, guardduty, sns, sqs, events.
- Used ONLY for display (for example listing what `s3:Get*` covers) and for the future "unused permissions" feature.
- Never imported by `allows`, the linker or any rule. A test enforces this.

## Single-definition modules
- `allows` and statement matching: `parsers/iam/evaluate.ts` only.
- Trust policy evaluation: `parsers/iam/trust.ts` only.
- IAM action list: `parsers/iam/actions.ts` only.
- Resource type -> node type/subtype table: `parsers/aws/type-map.ts` only.
- Concrete probe actions used by the linker to decide `read`/`write`/`pass-role`/`invoke` edges: `parsers/aws/action-classes.ts` only (`READ_PROBES`, `WRITE_PROBES`, ...).
- `write` edges (implemented by the attack-paths spec): identity to a `data` or `secret` node only (S3 `s3:PutObject` on `<bucket>/*`, DynamoDB `dynamodb:PutItem`, Secrets Manager `secretsmanager:PutSecretValue`), decided by `allows()` like `read` (allow = certain, unknown = conditional, deny = none). None to `compute` nodes or RDS: that would add routes (compute to its role) and belongs to a later spec. A `read` and a `write` edge between one pair collapse into one path step (`risk-scoring.md`).
- A scanner tag `scanner_finding` on a `compute` node becomes the finding `vuln:<value>` (`VULN_TAG_KEY`, `vulnFact` in `parsers/aws/facts.ts`).
- Managed policies (iac-parsers task 18.2, core part): `aws_iam_policy` becomes a `policy` node (subtype `managed`) with its statements; `aws_iam_role_policy_attachment` and `aws_iam_user_policy_attachment` are satellites that add the attached policy's statements to the role or user (`aws_iam_user` is an `identity` node, subtype `user`, with the same read, pass-role and assume derivations as a role). The attached policy is a customer managed policy of the plan (by reference, or by its literal ARN) or an AWS managed policy named by ARN `arn:aws:iam::aws:policy/<Name>`, resolved through `parsers/iam/aws-managed.ts` (ten policies, copied from the AWS Managed Policy Reference, verification date in its header; refreshed by `node scripts/gen-aws-managed.mjs`). An AWS managed policy not in the table, a customer policy not in the plan, or a `policy_arn` that is unknown with no reference, gives a warning and the finding `unknown:managed-policy` on the identity: never "zero permissions". A customer policy whose document is unknown at plan time gives the identity `unknown:policy`. Evidence for a statement with many actions lists the first 8 and "(and N more)". Not done yet: IAM groups, group attachments, inline user policies (`aws_iam_user_policy`).
- Two findings for the fix cost rubric (implemented by the blast-radius spec; ids in `graph/findings.ts`, re-exported by `parsers/aws/facts.ts`): `iam:admin-equivalent` on an identity whose policies allow `*` or `iam:*` on `*` with a certain `allows()` verdict (set in the linker's identity permissions loop; a conditional verdict does not set it; AWS managed policies named only by ARN are not expanded), and `net:service-port-open` on an exposed node whose world-open tcp/udp rule covers a port that is not in `ADMIN_PORTS` (set by `portFindings` in `parsers/aws/exposure.ts`; an all-ports rule does not set it). Neither changes an edge, a weight or a risk score.
- Concrete probe actions used by the linker to decide `read`/`write`/`pass-role`/`invoke` edges: `parsers/aws/action-classes.ts` only.
- RDS read probe rule: `rds-db:connect` grants access only when IAM database authentication is on. The linker probes it only when the instance has `iam_database_authentication_enabled = true` (a known `true`). Otherwise there is no `read` edge to the instance; a database is reached through the secret that holds its password (`credential` edge). An Unknown value adds the finding `unknown:iam_database_authentication_enabled` and no edge.
- Privilege-escalation pattern matching belongs to a later spec; action names it uses are listed in `security-rules.md`.
