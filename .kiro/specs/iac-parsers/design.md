# Design Document

## Overview

This design implements the `iac-parsers` spec in `packages/engine/src/parsers/`. It reads Terraform plan JSON and IAM JSON and produces `NormalizedResource[]` for the `GraphBuilder`. HCL and CloudFormation are deferred; the design keeps one seam for them (`RawResource`).

Shared conventions live in `.kiro/steering/iac-parsing.md` (addresses, source references, unknown values, plan JSON facts, ARN synthesis, diagnostics, `PolicyStatement`, `allows`, trust policies). Vocabulary, default weights and the `confidence` field live in `.kiro/steering/graph-model.md`. This document does not restate them; it describes modules, algorithms and how the three haunted houses come out.

The plan-parsing facts below were checked against the committed `fixtures/haunted-houses/{manor,asylum,possessed-lab}/plan.json` (format_version 1.2): no data sources, no `prior_state`, no modules; policy attributes are resolved JSON strings; cross-resource links exist only as `configuration` references; secrets are flagged in `sensitive_values`.

### Design decisions

- **Patterns, not expansion.** Policies are stored as written. One function, `allows`, answers permission questions. The action list is display-only and is never imported by the evaluator.
- **Two-stage mapping with a seam.** Loader (format) -> `RawResource[]` -> `mapAndLink` (AWS semantics). A future HCL or CloudFormation loader only produces `RawResource[]`.
- **References are first-class.** In a plan, most links (`role`, `task_role_arn`, `uri`, `ingress` source) are absent from values and exist only as `configuration` references. The loader resolves them to addresses and stores them next to the values.
- **Secrets never enter the pipeline.** The loader redacts `sensitive_values` leaves before building a RawResource.
- **Edges are decided by `allows`, with the planned ARN when known and a synthesized ARN otherwise.** The linker asks `allows(statements, probeAction, arn)`; `allow` gives a `certain` edge, `unknown` a `conditional` edge, `deny` no edge.
- **Pure and deterministic.** Loaders, mapper and linker are pure functions of their input; everything is sorted before it leaves a module.
- **Core path first.** Everything the three houses do not need is optional in `tasks.md`.

## Architecture

```mermaid
flowchart LR
  PJ[plan.json string/object] --> LP[plan loader]
  IJ[IAM JSON string/object] --> LI[iam loader - optional]
  FUT[HCL / CloudFormation loaders - later spec] -.-> RAW
  LP --> RAW[RawResource list]
  LI --> RAW
  RAW --> MAP[AWS mapper]
  MAP --> MR[MappedResource list]
  POL[parsePolicyDocument] --> MAP
  MR --> LINK[linker]
  EVAL[allows / trust] --> LINK
  ARN[arn.ts] --> LINK
  AC[action-classes.ts probes] --> LINK
  EDGES[graph/edges helpers] --> LINK
  LINK --> NR[NormalizedResource list]
  NR --> RS[ResourceSourceResult]
  RS --> GB[GraphBuilder - security-graph]
  ACT[actions.ts - display only] -. never imported by .-> EVAL
```

`mapAndLink(raw: RawResource[], options) -> { resources, errors, skipped }` is the shared back half. The two loaders (`terraformPlanSource`, `iamJsonSource`) are `load = (input) => mapAndLink(loadRaw(input))`.

### Layout (per `structure.md`)

```
packages/engine/src/parsers/
├── types.ts            # RawResource, RawValue, Unknown, Redacted, MappedResource, ParserOptions
├── limits.ts           # input size / depth guard, safeJsonParse
├── terraform-plan.ts   # terraformPlanSource + plan loader
├── iam.ts              # iamJsonSource + loader (optional task)
├── detect.ts           # detectFormat, parseAny routing table (optional task)
├── map-and-link.ts     # mapAndLink
├── aws/
│   ├── type-map.ts     # AWS type -> node type/subtype (single definition)
│   ├── facts.ts        # finding ids (single definition)
│   ├── action-classes.ts  # probe actions, service->create-action table
│   ├── arn.ts          # ARN synthesis
│   ├── mapper.ts       # RawResource -> MappedResource
│   └── linker.ts       # MappedResource[] -> NormalizedResource[]
└── iam/
    ├── policy.ts       # parsePolicyDocument, serializePolicy
    ├── match.ts        # glob matcher (* and ?), tri-state matching
    ├── evaluate.ts     # allows()
    ├── trust.ts        # trust policy evaluation, OIDC exposure
    └── actions.ts      # bundled action list + matchingKnownActions, isKnownService (display only)
```

`SourceError.severity` is added in `graph/resource.ts` (the only existing file this spec changes besides task 1).

## Components and Interfaces

### types.ts

```ts
export type Unknown = { unknown: true; ref: string; refs: string[] }; // refs = resolved addresses, may be empty
export type Redacted = { redacted: true };
export type RawValue = string | number | boolean | null | Unknown | Redacted | RawValue[] | { [k: string]: RawValue };

export interface RawResource {
  address: string;                 // e.g. 'aws_lambda_function.api'
  awsType: string;                 // e.g. 'aws_lambda_function'
  attributes: Record<string, RawValue>;
  /** Resolved references per attribute path, e.g. { 'role': ['aws_iam_role.fn'] }. Path = dot-joined keys with array indexes. */
  refs: Record<string, string[]>;
  source: { file: string; line: number };
}
export interface MappedResource { raw: RawResource; draft: NormalizedResource /* no relationships yet */; statements: PolicyStatement[]; trust: PolicyStatement[]; }
export interface ParserOptions { sourceLabel?: string; accountId?: string; lineIndex?: Record<string, { file: string; line: number }>; }
```

Accessors `valueAt(raw, path)`, `refsAt(raw, path)` and `isUnknown`/`isRedacted` are the only way mapper and linker read attributes, so a loader change never leaks into them.

### Plan loader (`terraform-plan.ts`)

1. `safeParse` the content with the limits guard (size, depth). Failure -> `error` Diagnostic.
2. Require `format_version` and at least one of `planned_values`, `resource_changes`, `configuration` (Requirement 2.7). A major version above 1 -> `warning`.
3. Walk `planned_values.root_module` (and `child_modules` recursively) and collect resources with `mode === 'managed'`; skip `delete`-only actions found in `resource_changes`.
4. For each resource build `attributes` from `values`; then overlay Unknowns from `change.after_unknown` (a `true` leaf becomes `{ unknown: true, ref, refs }`), and Redacted from `sensitive_values` (a `true` leaf becomes `{ redacted: true }`).
5. Walk `configuration.root_module.resources[]` by address and, for each `expressions` tree, fill `refs[path]`: for every `references` array, keep entries that are a known address after stripping a trailing attribute (`aws_iam_role.fn.arn` -> `aws_iam_role.fn`); sort and de-duplicate. Blocks are arrays; the config array index aligns with the values array index. For an Unknown leaf, `ref` is the first raw reference string and `refs` the resolved addresses.
6. Apply `sourceLabel` to addresses and `refs`, apply `lineIndex` if given. Read the provider region from `configuration.provider_config.aws.expressions.region.constant_value` into a `__provider.region` side value (never `access_key` / `secret_key`).
7. Hand off to `mapAndLink`.

### AWS mapper (`aws/mapper.ts`)

- `type-map.ts` decides node type/subtype; folded/satellite types and context-only types are listed there with a `role` field: `node | satellite | context | unsupported`.
- Satellites are attached to their owner before mapping: API Gateway `resource`/`method`/`integration` -> `rest_api_id` ref; LB `listener`/`target_group` -> `load_balancer_arn` / `default_action` refs; `aws_ecs_task_definition` -> the ECS service that references it; `aws_secretsmanager_secret_version` -> its secret; security groups stay available to the linker (no node).
- Sets `name` (Name tag, `name`/`function_name`/`identifier`/`bucket`, else address), `tags` (`tags_all`, else `tags`; ECS service gets the task definition tags underneath), `exposure` (public IP, `internal = false`), findings from `facts.ts` (`ec2:imdsv1` from `http_tokens = optional`, `s3:public-acl`, `lambda:url-auth-none`, `rds:publicly-accessible`, `rds:managed-master-secret`, `unknown:<attr>`).
- Parses `policy`, `assume_role_policy` (string -> `parsePolicyDocument`). An Unknown policy -> finding `unknown:policy` and a `warning`.
- Sets `sensitivity` with `defaultSensitivity(type, tags)` (`graph/sensitivity.ts`, the one code definition of the steering "Sensitivity rule"); 0 stays unset. The GraphBuilder does NOT apply the rule, it only defaults an unset value to 0, so every source must call it. (An earlier draft of this design assumed the builder applied it; that was wrong and was corrected in task 10.)

### Policy model (`iam/policy.ts`)

`parsePolicyDocument(doc: unknown, source) -> { statements, errors }` accepts a string (URL-decoded if it starts with `%7B`) or object, `Statement` as object or array, and each of `Action`, `NotAction`, `Resource`, `NotResource`, `Principal`, `NotPrincipal`, `Condition` in every legal shape. It keeps patterns, sorts and de-duplicates lists, and drops only a malformed statement (reporting it). `serializePolicy(statements)` is the inverse, emitting arrays for lists and `Version: "2012-10-17"`.

### Matcher and `allows` (`iam/match.ts`, `iam/evaluate.ts`)

Glob match, `*` and `?` only, iterative two-pointer with a single backtrack point per `*` (worst case O(n x m), no exponential behavior):

```ts
function globMatch(pattern: string, text: string, fold: boolean): boolean {
  if (fold) { pattern = pattern.toLowerCase(); text = text.toLowerCase(); }
  let p = 0, t = 0, star = -1, mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) { p++; t++; }
    else if (p < pattern.length && pattern[p] === '*') { star = p++; mark = t; }
    else if (star !== -1) { p = star + 1; t = ++mark; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}
```

Tri-state: `matchPattern(pattern, text, fold) -> 'match' | 'no-match' | 'maybe'`. If the pattern has `${`, replace each `${...}` with `*`; no match under that relaxation -> `no-match`, a match -> `maybe`. A statement's applicability = AND over (action list, resource list), each being OR over patterns, inverted for `NotAction`/`NotResource` (`maybe` stays `maybe`).

`allows(statements, action, resource)` classifies each statement as `definite` (applicable, no conditions), `soft` (applicable `maybe` or conditional) or `none`, then:

```
if any definite Deny                   -> 'deny'
if no Allow in definite or soft        -> 'deny'
if any soft Deny                       -> 'unknown'
if any definite Allow                  -> 'allow'
otherwise                              -> 'unknown'
```

Non-array input, non-string action or resource -> `'unknown'`, never a throw. It imports only `match.ts` and types.

### Trust (`iam/trust.ts`)

`trustAdmits(trustStatements, principal: { kind: 'AWS' | 'Service' | 'Federated'; value: string }) -> 'allow' | 'unknown' | 'deny'` and `publicAssume(trustStatements) -> { exposed: boolean; confidence: 'certain' | 'conditional'; evidence: string }`. Rules are in `iac-parsing.md`. For the possessed lab: Federated `.../oidc-provider/token.actions.githubusercontent.com`, `:aud` `StringEquals` and `:sub` `StringLike` `repo:*` -> exposed, `certain`.

### ARN resolution (`aws/arn.ts`)

```ts
interface ResolvedArn { arn: string; source: 'planned' | 'synthesized'; stem?: string /* synthesized ids only */ }
makeArnContext(rawResources, options) -> { account, regionOf(raw) }
resolveArn(raw, ctx) -> ResolvedArn
exactArnWarnings(resolved: Map<address, ResolvedArn>, policies: Array<{ owner: string; statements: PolicyStatement[] }>) -> SourceError[]
```

`resolveArn` returns the planned `arn` (`valueAt(raw, 'arn')` is a non-empty string, not Unknown or Redacted) with `source: 'planned'`; otherwise it synthesizes per the shapes in `iac-parsing.md`. Synthesized shapes that contain a generated id also return a `stem` (the ARN up to the placeholder). Account detection scans the string values of all parsed policy statements for `arn:aws:...:<12 digits>:`; it is only needed for synthesized ARNs.

`exactArnWarnings` runs once per scan: for every resource with `source: 'synthesized'` and a `stem`, and every statement Resource entry without `*`/`?` that starts with that stem, is longer than it and differs from the synthesized ARN, it emits a `warning` (`policy <owner> statement <sid or index> has exact ARN <arn> for <resource address>; the plan has no generated id, so it cannot be matched and an edge may be missing`). It never emits for `planned` ARNs and never for wildcard patterns. The warning text contains ARNs only, never attribute values.

### Probe actions (`aws/action-classes.ts`)

```ts
export const READ_PROBES: Record<string /*subtype*/, { actions: string[]; resourceOf: (arn: string) => string[] }> = {
  s3:              { actions: ['s3:GetObject'],                     resourceOf: (a) => [`${a}/*`] },
  dynamodb:        { actions: ['dynamodb:GetItem'],                 resourceOf: (a) => [a] },
  'secrets-manager': { actions: ['secretsmanager:GetSecretValue'],  resourceOf: (a) => [a] },
  'kms-key':       { actions: ['kms:Decrypt'],                      resourceOf: (a) => [a] },
  // RDS is probed ONLY when iam_database_authentication_enabled is a known true (see `applies`).
  rds:             { actions: ['rds-db:connect'],                   resourceOf: (_) => ['arn:aws:rds-db:REGION:ACCOUNT:dbuser:db-AAAAAAAA/*'],
                     applies: (raw) => valueAt(raw, 'iam_database_authentication_enabled') === true },
};
export const PASS_ROLE_CREATE_PROBES: Record<string /*service principal*/, string> = {
  'lambda.amazonaws.com': 'lambda:CreateFunction',
  'ec2.amazonaws.com': 'ec2:RunInstances',
  'ecs-tasks.amazonaws.com': 'ecs:RunTask',
};
export const INVOKE_PROBES = { lambda: 'lambda:InvokeFunction', 'bedrock-agent': 'bedrock:InvokeAgent' };
```

(`REGION`/`ACCOUNT` are filled by `arn.ts`.) An edge is emitted for a target when the strongest result over its probes is `allow` (certain) or `unknown` (conditional). `write` probes are added by the optional write task.

### Linker (`aws/linker.ts`)

Builds indexes once (by address, by subtype, security-group membership, target-group membership, statement set per identity), then derives relationships in a fixed order. Every relationship uses the edge helpers; `evidence` is `{ file, line, statement }` where `statement` is the policy statement JSON (secrets never included) or the attribute and reference text (for example `uri references aws_bedrockagent_agent.support`).

| Derivation | Source of truth in the plan | Edge |
| --- | --- | --- |
| EC2 runs as role | `iam_instance_profile` ref -> profile `role` ref -> role | `compute -runs-as-> role` (weight `runsAsWeight`) |
| Lambda / agent / ECS runs as role | `role` / `agent_resource_role_arn` / task def `task_role_arn` refs | `runs-as` |
| Identity policies | `aws_iam_role_policy.role` ref -> parsed statements per role | feeds read, invoke, pass-role, assume |
| Role reads data/secret | `allows` with read probes on the resolved ARN (planned, else synthesized); RDS only with IAM database authentication on | `read` |
| Role passes role | `allows(iam:PassRole)` + target trust service + create probe | `pass-role` |
| Role assumes role | `allows(sts:AssumeRole)` + target trust admits source | `assume` |
| Role invokes Lambda / agent | `allows` with invoke probes | `invoke` |
| Function URL | `function_name` ref | `entry -invoke-> compute`; `fromInternet invoke` when `authorization_type = NONE` |
| API Gateway | method `rest_api_id` ref, `authorization = NONE` | `fromInternet invoke` on the API entry |
| API -> agent | integration `uri` refs an `aws_bedrockagent_agent` | `entry -prompt-> ai` |
| LB exposure | `internal = false` and an `lb` SG ingress containing `0.0.0.0/0` or `::/0` | `fromInternet network` on the LB entry |
| LB -> service | listener `default_action.target_group_arn` -> target group <- service `load_balancer.target_group_arn`; service SG ingress admits LB SG | `entry -network-> compute` |
| EC2 exposure | instance `vpc_security_group_ids` refs -> SG ingress `0.0.0.0/0` | `fromInternet network` on the instance |
| OIDC role | `publicAssume(trust)` | `fromInternet assume` on the role |
| Secret credential | rules (a), (b), (c) of Requirement 6.2 | `secret -credential-> data` |

Security group reading: a SG is admitting internet when any `ingress` entry has `0.0.0.0/0` or `::/0` in `cidr_blocks` / `ipv6_cidr_blocks` (the planned value of the SG is known). A SG admits another SG when the `ingress` expression's `refs` contain that SG (the planned `security_groups` is absent because it is computed). Ports are recorded in the evidence only.

Unknown handling: a missing or Unknown attribute that decides exposure adds `unknown:<attr>` and emits no `fromInternet` (Requirement 6.7). A missing target emits a `warning` and no relationship (Requirement 6.6).

Output: `NormalizedResource[]` sorted by address; each resource's `relationships` sorted by `(to, kind)`, `fromInternet` by `kind`.

### Public API (`index.ts` additions)

`terraformPlanSource`, `mapAndLink`, `parsePolicyDocument`, `serializePolicy`, `allows`, `matchingKnownActions`, `isKnownService`, types; optional tasks add `iamJsonSource`, `parseAny`, `detectFormat`.

### Linker decisions (as implemented in `aws/linker.ts`)

- **Inputs and outputs.** `linkResources(mapResult, { accountId?, sourceId? }) -> { resources, errors }`. Resources are sorted by address; each resource's relationships are de-duplicated per `(to, kind)` (a `certain` edge beats a `conditional` one, then the smallest evidence wins) and sorted by `(to, kind)`; `fromInternet` is one entry per kind.
- **Evidence.** Policy-derived edges carry the file and line of the granting statement and the text `<policy address>: <Effect> <actions> on <resources> [if <conditions>]`. The granting statement is the unconditional one when there is one. Pass-role evidence also names the create permission and the trusted service; assume evidence names the trust policy.
- **`assume` needs both sides.** The identity policy must allow `sts:AssumeRole` on the target ARN AND the target's trust policy must admit the identity (Requirement 6.2). In AWS a same-account trust policy that names the role ARN directly is sufficient without an identity permission; this is not modelled, so such a link is missed rather than invented.
- **EC2 exposure.** A security group open to `0.0.0.0/0` or `::/0` exposes an instance when `associate_public_ip_address` is `true` (certain). An absent or null value depends on the subnet, so the exposure is declared with confidence `conditional`. `false` or Unknown declares nothing (Unknown already has a finding from the mapper).
- **Load balancer exposure.** `internal` not true and an open group in `security_groups`. Without any resolvable security group the node gets `unknown:security_groups` and no exposure; an Unknown CIDR gets `unknown:security_group.ingress.cidr_blocks`; EC2 without a group gets `unknown:vpc_security_group_ids`.
- **Network edges.** (1) Load balancer -> ECS service through listener -> target group <- service: certain when a service security group admits the load balancer's group or is open to the internet, blocked when the service has groups that admit neither, `conditional` when the service has no security group in the plan. (2) Any `entry`/`compute` node -> `compute`/`data` node whose security group lists one of the source's groups under `ingress`. Both rules can derive the same edge; one is kept.
- **API Gateway.** A method with `authorization = NONE` and no `authorizer_id` exposes the API (`fromInternet` invoke on the API node). An integration's `uri` that references an agent gives `api -prompt-> agent`; one that references a Lambda function gives `api -invoke-> function`. The integration's `credentials` role is NOT linked (the design keeps the gateway role off the path).
- **Defensive guard.** A relationship whose target is not a node is dropped with a warning; every derivation checks its targets, so this should be unreachable.
- **Not derived (optional tasks):** `write`, S3 public exposure, managed policy attachments, users and groups, role `inline_policy` blocks, LB target group attachments for EC2, separate security group rule resources.

## Worked example: the three houses

Edges the linker must produce (weights are defaults; `confidence` `certain` for all, because the house policies have no conditions). These are the edges of `fixtures/haunted-houses/*/expected.json` plus context edges.

| House | Edges on attack paths |
| --- | --- |
| manor | `internet -network-> compute:aws_instance.web` (SG `web` ingress `0.0.0.0/0`); `web -runs-as-> identity:aws_iam_role.web` (1, `http_tokens = optional`); `role -read-> data:aws_s3_bucket.customers` (`s3:*` on `*`, probe `s3:GetObject` on `arn:aws:s3:::manor-customer-records-example/*`) |
| asylum | `internet -invoke-> entry:aws_lambda_function_url.api` (`NONE`); `url -invoke-> compute:aws_lambda_function.api`; `function -runs-as-> role fn`; `fn -pass-role-> role admin` (`iam:PassRole` on `*`, admin trust = lambda service, `lambda:CreateFunction` on `*`); `admin -read-> secret` (`*` on `*`); `secret -credential-> data:aws_db_instance.customers` (DB `password` references the secret version, whose `secret_id` references the secret). The admin role has NO direct `read` edge to the database: `iam_database_authentication_enabled` is not true, so `rds-db:connect` is not probed. The committed `asylum/expected.json` matches (updated in task 10.0). |
| possessed-lab | `internet -invoke-> entry:aws_api_gateway_rest_api.chat` (method `authorization = NONE`); `chat -prompt-> ai:aws_bedrockagent_agent.support` (integration `uri` references the agent); `agent -runs-as-> role agent_tools`; `agent_tools -read-> customer_data`; `internet -network-> entry:aws_lb.web` (LB not internal, SG `lb` ingress `0.0.0.0/0`); `lb -network-> compute:aws_ecs_service.legacy` (listener -> target group <- service; SG `app` ingress references SG `lb`); `service -runs-as-> role task` (task def `task_role_arn`); `task -read-> orders`, `task -read-> partner_keys` (secret ARN pattern `...partner-keys-*` matches `...-AAAAAA`); `internet -assume-> role ci_deploy` (OIDC `sub` `repo:*`); `ci_deploy -read-> tf_state`; `ci_deploy -assume-> role deploy` (policy allows `sts:AssumeRole` on `...role/lab-deploy-role`, deploy trust names `...role/lab-ci-deploy-role`); `deploy -read-> customer_data`, `deploy -read-> partner_keys` |

Extra edges that exist but are not on any listed path (for example `chat_gateway -invoke-> agent`, `admin -invoke-> function`, `admin -pass-role-> fn role`) are expected and harmless.

## Error handling

- Parsers never throw on data; a catch-all wraps each loader and maps an unexpected exception to one `error` Diagnostic (`internal error in <file>`) so one bug cannot take down a scan. Tests assert that this wrapper is never hit on the property inputs.
- Diagnostics: `{ source, message, file, line?, severity }`. Messages never contain attribute values; redacted values are `[redacted]`.
- Limits (`limits.ts`): 20 MB per file (`MAX_FILE_BYTES`, exported), depth 100, string length cap per policy 20 KB (Bedrock/IAM maximum is smaller), at most 10,000 statements per call.

## Testing strategy

Vitest plus fast-check (`numRuns` at least 100), under `packages/engine/test/parsers/` and `test/properties/`.

### Generators
- `arbAction`: `service:Name` with mixed case, digits, odd services not in the action list; `arbResourceArn`; `arbPattern(text)` (derives a matching pattern from a text by replacing runs with `*`/`?`).
- `arbStatement`, `arbPolicy` (valid), `arbPolicyJson` (valid documents in all legal shapes), `arbMutation` (truncate, swap characters, delete keys).
- `arbPlan`: small plan-shaped objects with resources, references and unknowns, plus arbitrary JSON.

### Properties (user-specified first)
1. `allows` with `{Allow, Action '*', Resource '*'}` and no Deny allows every generated `(action, resource)`.
2. An unconditional matching Deny always gives `deny`, whatever other statements exist and in any order.
3. Adding an Allow statement never lowers the result (`deny < unknown < allow`); in particular `allow` never becomes `deny`.
4. Policy round trip: parse -> serialize -> parse equals the first parse, and `allows` agrees on generated probes.
5. Parsers (plan; IAM when implemented) never throw and always return `{ resources, errors }` for arbitrary strings, JSON and mutations.
6. Conditional or policy-variable Allows never yield `allow`.
7. `allows` is independent of statement order; actions are case-insensitive.
8. `globMatch` agrees with a reference regex implementation.
9. Parsing is deterministic and order-independent in the order of resources and keys.
10. Every produced `NormalizedResource` passes `NormalizedResourceSchema`, and every relationship target is in the result.
11. No sensitive value of the input appears in the serialized output.

### Unit and fixture tests
- Per-house graph test from `plan.json` (Requirement 9.14) and snapshot (9.12).
- Plan loader: after_unknown, sensitive redaction, reference resolution (attribute and resource form), nested blocks, delete-only actions, bad `format_version`, empty and malformed input.
- Mapper: each supported type; folded satellites; ECS tag merge; findings; context types skipped silently.
- Linker: each derivation positive and negative; conditional policy gives `conditional`; Deny removes an edge; unknown attribute gives no exposure plus finding.
- ARN resolution: planned `arn` wins over synthesis; synthesis per shape; account detection (single, none, several).
- Exact-ARN warnings: known planned `arn` plus an exact-ARN policy gives an edge and no warning; Unknown `arn` plus an exact ARN with a generated id gives one warning naming statement and resource; wildcard pattern gives an edge and no warning.
- RDS: the asylum admin role (`*` on `*`) has no direct `read` edge to the database and the secret has a `credential` edge to it; an instance with `iam_database_authentication_enabled = true` and `rds-db:connect` allowed gets a `read` edge; an Unknown value gives the finding and no edge.
- Escalation action names against natural patterns (`iam:Attach*`, `iam:*`, `*`).
- Architecture test: `evaluate.ts` and the linker do not import `actions.ts`; `src/parsers` has no Node-only imports.

## Risks and limits

- **Synthetic ARNs.** An exact policy ARN containing a generated id (secret suffix, agent id, key id, RDS resource id) cannot match a synthesized ARN. The linker raises a `warning` naming the statement and the resource instead of silently dropping the edge. Planned ARNs (resources already in state) match exactly and never warn. Patterns and `*` always work.
- **Asylum answer key (resolved).** With the RDS probe rule the asylum has two paths (secret; secret then database), five all-path choke points and no direct `admin -read-> db` edge. `asylum/expected.json`, its README, the `haunted-houses` requirements 2.7 to 2.9 and design, and the fixture test were updated; task 10.0.
- **Account id detection** relies on literals in policies; a plan with several accounts needs the `accountId` option.
- **`read`/`write` parallel edges.** Not an issue for core (read only). Adding `write` (optional) needs the `attack-paths` spec to collapse parallel edges by node sequence, since the answer keys list only `read`.
- **No condition evaluation.** Every `Condition` makes a result `unknown`, so such edges are `conditional`. Over-reporting is possible; it is marked, not hidden.
- **Terraform not installed here.** The plans are committed; no task needs Terraform.
- **Plan schema drift.** `format_version` above 1 gives a warning; AWS provider attribute names in the plan can change (the provider is pinned in the fixtures to 6.73.0).

## Open points

- Whether the optional `write` task waits for the `attack-paths` collapse rule (recommended) or ships with the collapse inside the linker (not recommended).
- Whether the IAM JSON loader should stay optional (current choice, per "not needed by the houses") or move into the core path because it is a named input in the product spec.

## Revisions after implementation

- **Terraform plan JSON is the only input.** The HCL parser, CloudFormation loader, IAM JSON loader and `parseAny` routing (optional tasks 12 to 14) were not built. Only `terraform show -json` output is parsed. Raw `.tf` text is used only by the remediation layer to write diffs, never to build the graph.
- **Edge `confidence`** was added first (task 1) so conditional IAM statements stay visible without changing weights.
- **Sensitivity** moved out of the mapper into `graph/sensitivity.ts` after a gap showed up in task 10.
- **Asylum answer key changed once (task 10.0).** The RDS probe rule removed the direct `admin -read-> db` step. This was approved before code was written; the `plan.json` and `main.tf` did not change.
- **Pulled into the core path** by `blast-radius`: `aws_iam_policy`, role and user policy attachments, `aws_iam_user`, and a bundled table of ten AWS managed policies (`parsers/iam/aws-managed.ts`, checked with the AWS Documentation MCP). An unknown managed policy gives a warning and `unknown:managed-policy`, never "no permissions". The admin probe is `iam:*`, not `*`, because the old probe called `PowerUserAccess` admin-equivalent.
- **Added by later specs:** `write` edges, exposure findings (`parsers/aws/exposure.ts`, also reads `aws_security_group_rule` and `aws_vpc_security_group_ingress_rule`), S3 policy, public access block and ACL folding, logging nodes (`aws_cloudtrail`, `aws_guardduty_detector`, `aws_flow_log`, EventBridge and SNS alert routes), `parsers/aws/logging-facts.ts` and `decoy-facts.ts`.
- **Still deferred:** tasks 12, 13, 14, 16, 17, `aws_apigatewayv2_*`, IAM groups, `aws_iam_user_policy`, `aws_kms_key` and S3 ownership controls. See `tasks.md`.
