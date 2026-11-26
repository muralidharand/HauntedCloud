# Design Document

## Overview

This design adds the remediation loop to `packages/engine` (`src/remediation/`, plus small additive changes in the linker, the policy parser and the plan source) and a Fix tab to the analyst view. Shared values (generators, parameter kinds, edge sources, validation shape, flags, residual steps, diff rules, properties 12 to 16) are in `.kiro/steering/remediation.md`; this document does not restate them, it says how they are built. Fix costs come from `fix-cost.ts` (FC-1 to FC-15); nothing here assigns a cost.

The loop, in engine terms:

```
Selection (choke | fixSet | finding)
  -> proposeFixes: step -> edges -> edge sources -> generator -> Proposal(ops, textPlan, parameters) | Residual
  -> text layer:   textPlan + .tf files -> diff (or snippet + reason)
  -> validateFixes: applyOps(RawResource[]) -> mapAndLink -> scan -> compare reachability, edges, min cut, required access
  -> approveFixes: flags + explicit override -> renderPatch (.diff / .txt)
```

### Design decisions

- **Ops on the model, text on the side.** A generator returns ops on `RawResource` attributes (what validation applies) and a declarative `textPlan` (what the text layer applies to `.tf` files). It never produces text. The two descriptions of one edit are checked against each other in tests (the values the ops set must appear in the produced text).
- **Edge sources are recorded by the linker.** The linker already knows which statement, rule or attribute creates each relationship; recording it there is exact, whereas re-deriving it from evidence strings would be guessing. The graph schema does not change.
- **Content matching where the plan order is not the source order.** `aws_security_group.ingress` is a set in the Terraform provider, so `ingress.<i>` in `plan.json` is not the i-th `ingress {}` block of the `.tf`. The text layer matches the block by content (`from_port`, `to_port`, `protocol`, the world-open entry) and falls back to a snippet when it finds zero or several. A policy `Statement` is an ordered list, so its index is reliable, and it is still checked against the action it should hold.
- **Validation compares reachability, never path lists.** Reachable crown jewels, newly reachable nodes, removed and added edges, min cut cost, exposed sensitivity and blast radius of `internet` all come from one BFS per scan and from fields `scan()` already returns. The top-k paths are shown, not used for decisions. One validation is one `mapAndLink` plus one `scan`.
- **Fail closed.** A generator or editor that cannot prove it is editing the right thing returns nothing; the step becomes residual (generator) or the proposal becomes a snippet (editor).
- **Pure and cheap to recompute.** `proposeFixes` does no scan, so the UI recomputes it on every keystroke in a parameter input. Only `validateFixes` scans.
- **One hash, no crypto.** Proposal ids use FNV-1a over a canonical string (no Node `crypto`).

### Decisions beyond the requirements (flag if you disagree)
1. **Proposal id** is a hash of generator, Target address, attribute path, statement index and condition detail (the edit site), not of the edge key. Two edges of one step that need the same edit (read and write from one statement) give one proposal whose `closes` lists both. Requirement 4.4 is adjusted to say so.
2. **Conflicts are simple.** Identical ops on the same attribute are applied once; different ops on the same attribute are a conflict. There is no cleverer merge. Requirement 7.2 is adjusted.
3. **Per-proposal validation is on request** (`validateFixes(..., { perProposal: true })`), not always, because a 10-step fix set would otherwise run 11 scans. The UI asks when the user expands a proposal. Requirement 7.1 is adjusted.
4. **`iam-scope-passrole` splits the statement** (changed after review). `iam:PassRole` is removed from the original statement and a new statement with only `iam:PassRole` on the named roles is appended; every other action keeps exactly its resources and conditions. A statement holding only `iam:PassRole` is edited in place. A wildcard action match (`iam:*`) cannot be split and is residual (`not-splittable`). `iam-scope-wildcard` still replaces matching `Resource` entries of the whole statement, and its summary lists the other actions that narrowing touches.
4a. **`adds-edge` is a warning** (changed after review): shown in the preview and the before and after card, never blocking. Only `opens-path` and `breaks-required-access` block, and only they can be overridden.
4b. **Approval needs a current validation** (changed after review). Validation is on request ("Check fix"). `plan.digest` covers the ops, parameter values, modes and rendered patch text; a validation carries the digest it ran on; `approveFixes` refuses a stale one. The demo flow is Fix, review, Check fix, Approve (two clicks after the review, not one).
5. **Shared managed policies.** A fix to an `aws_iam_policy` attached to several identities changes all of them. The summary says "attached to N identities"; validation shows the effect.
6. **Literal ARNs in policy diffs** (changed during implementation). A suggestion carries `hclRef` for display, but a diff or snippet writes the literal ARN: a reference such as `aws_iam_role.fn.arn` inside `jsonencode` makes the policy unknown at plan time, which would hide the fixed policy from the scanner on the next plan (see the fixture generation notes). The note says to confirm the account id.
7. **Residual alternatives are not computed.** The Possessed Lab `lb -> ecs` step may have an equally cheap generated alternative (`internet -> lb`); the residual step lists mitigations only. Offering alternatives is a possible follow-up.

## Architecture

```mermaid
flowchart LR
  RAW[RawResource list] --> ML[mapAndLink]
  ML --> RES[NormalizedResource list]
  ML --> ES[edgeSources, findingSources]
  RES --> SCAN[scan]
  SCAN --> CTX[RemediationContext]
  ES --> CTX
  RAW --> CTX
  TF[.tf Source Files] --> CTX
  CTX --> PROP[proposeFixes]
  SEL[Selection + values] --> PROP
  PROP --> PLAN[FixPlan: proposals, residual]
  PLAN --> TXT[text layer: renderPlan]
  TXT --> DIFFS[diff or snippet per proposal]
  PLAN --> VAL[validateFixes]
  CTX --> VAL
  VAL --> APPLY[applyOps]
  APPLY --> ML2[mapAndLink]
  ML2 --> SCAN2[scan]
  SCAN2 --> CMP[compare with CTX scan]
  CMP --> V[Validation]
  V --> APP[approveFixes]
  APP --> PATCH[renderPatch: .diff / .txt]
  V --> UI[Fix tab, ghosted edges]
  DIFFS --> UI
  PATCH --> UI
```

### Package layout (per `structure.md`)

```
packages/engine/src/
├── parsers/
│   ├── aws/
│   │   ├── sources.ts        # NEW: EdgeSource, SourceRecorder, edgeSourceKey
│   │   ├── linker.ts         # records sources at each relationship site
│   │   └── exposure.ts       # IngressRule gets `path`
│   ├── iam/{types,policy}.ts # PolicyStatement.origin
│   ├── map-and-link.ts       # returns edgeSources, findingSources
│   └── terraform-plan.ts     # PlanSourceResult.remediation (additive)
└── remediation/
    ├── types.ts              # zod schemas and types (Op, TextPlan, Parameter, Proposal, Residual, Validation, FixPlan)
    ├── context.ts            # buildRemediationContext
    ├── parameters.ts         # kinds, validators, placeholders, injection check, suggestions
    ├── propose.ts            # proposeFixes: selections, dispatch, dedupe, conflicts
    ├── residual.ts           # mitigations for residual steps
    ├── apply.ts              # applyOps, JSON pointer helpers, op rules
    ├── validate.ts           # validateFixes, approveFixes
    ├── patch.ts              # renderPatch (.diff text, snippets text)
    ├── ids.ts                # fnv1a, proposalId
    ├── fixes/
    │   ├── index.ts          # FIX_GENERATORS registry + guidance list
    │   ├── common.ts         # world CIDR helpers, statement matching
    │   └── sg-restrict-cidr.ts, iam-scope-wildcard.ts, iam-scope-passrole.ts, s3-public-access-block.ts,
    │       lambda-url-auth-iam.ts, apigw-method-auth-iam.ts, oidc-pin-sub.ts, imdsv2-required.ts
    └── text/
        ├── lexer.ts          # HCL-aware scanner (strings, interpolation, comments, heredocs)
        ├── hcl-block.ts      # locateResourceBlock, attribute, nested block and list entry editors
        ├── policy-edit.ts    # statement navigation inside jsonencode(...) and JSON heredoc
        ├── render-plan.ts    # textPlan + Source Files -> TextEdit[] or a fallback reason
        ├── unified-diff.ts   # Myers line diff, hunks, preamble
        └── snippet.ts        # corrected HCL attribute or statement, labelled
```

`remediation/` imports `graph/`, `analysis/`, `parsers/` (`mapAndLink`, `RawResource` types) and `scan`. Nothing under `parsers/` or `analysis/` imports `remediation/`. `scan.ts` does not change.

## Components and Interfaces

### 1. Edge sources (parsers)

```ts
// parsers/aws/sources.ts
export interface EdgeSource {
  address: string;          // resource holding the attribute (the policy resource, not the role it is attached to)
  attributePath: string;    // 'authorization_type' | 'ingress.2' | 'policy' | 'assume_role_policy' | 'acl' | ...
  statementIndex?: number;  // position in the document's Statement array
  detail?: string;          // e.g. 'StringLike:token.actions.githubusercontent.com:sub', 'cidr:0.0.0.0/0'
}
export type EdgeSources = ReadonlyMap<string, readonly EdgeSource[]>;   // key: `${fromAddress}|${kind}|${toAddress}`
export const edgeSourceKey = (from: string, kind: string, to: string): string => `${from}|${kind}|${to}`;
export const findingSourceKey = (address: string, finding: string): string => `${address}|${finding}`;
```

- `linker.ts` creates one `SourceRecorder` per run. At each site that adds a relationship the recorder is called with the same `(from, kind, to)` and the source: function URL and API method exposure (`authorization_type`, `authorization`); security group exposure (one source per world-open rule: inline `ingress.<i>` with `detail: 'cidr:0.0.0.0/0'`, or the standalone rule resource); bucket exposure (`acl` or the bucket policy resource); trust-based exposure and role-to-role assume (the role's `assume_role_policy`, statement index, `detail` = operator and condition key); permission edges (`read`, `write`, `invoke`, `escalate`, `pass-role`, `assume`: the policy resource and statement index of the `Explained` statement); `runs-as` from an instance (`iam_instance_profile`). Kinds without a generator (`credential`, `prompt`, the rest of `runs-as`) are recorded only where cheap; they give a residual step, never a guess.
- `Sourced` in the linker gets `ownerAddress` (the policy resource) next to `owner` (the display string that already says "attached by ..."). `PolicyStatement.origin = { attribute: 'policy' | 'assume_role_policy', index }` is set by `parsePolicyDocument` (the caller passes the attribute name); statements merged from a document keep their original index.
- Duplicates that merge into one edge merge their sources; the list is sorted by `(address, attributePath, statementIndex, detail)` with `compareStrings`.
- `exposure.ts`: `IngressRule` gets `path` (`ingress.<i>` inline, `''` for a standalone rule resource, whose address is the source address).
- `findingSources` is recorded for `net:admin-port-open:<port>`, `net:all-ports-open` (the same rules as the edge) and `iam:admin-equivalent` (the statements of the probe verdict).
- `mapAndLink` returns `{ resources, errors, skipped, edgeSources, findingSources }`. Existing callers ignore the new fields.
- **Snapshot impact.** Node and edge outputs are unchanged. Parser unit tests that deep-equal `PolicyStatement` objects gain the `origin` field; the serialized graph does not include statements. The task regenerates those expectations once and the diff must contain only `origin`.

### 2. Types (`remediation/types.ts`, zod, strict)

```ts
Op =
  | { op: 'set'; address: string; path: string; value: RawValue }
  | { op: 'unset'; address: string; path: string }
  | { op: 'add-item'; address: string; path: string; value: RawValue }
  | { op: 'remove-item'; address: string; path: string; value: RawValue }            // removes the matching list entry
  | { op: 'json-set'; address: string; path: string; pointer: string; value: RawValue } // RFC 6901 pointer into a JSON-string or object attribute
  | { op: 'json-remove-item'; address: string; path: string; pointer: string; value: string }       // pointer '/Statement/<i>/Action'
  | { op: 'json-add-statement'; address: string; path: string; statement: RawValue }                // appended to /Statement
  | { op: 'add-resource'; resource: RawResource }

HclExpr  = { literal: string } | { ref: string; resolved: string }                   // ref: 'aws_iam_role.fn.arn'
TextPlan =
  | { kind: 'set-attribute'; address; block?: { name: string; createIfMissing: boolean }; attribute: string; from?: string; to: HclExpr }
  | { kind: 'replace-list-entry'; address; block?: { name: string; match: Record<string, string | number> }; attribute: string; from: string; to: HclExpr[] }   // [] removes the entry
  | { kind: 'policy-statement'; address; attribute: 'policy' | 'assume_role_policy'; statementIndex: number;
      expect: { actions?: string[]; conditionKey?: string }; field: 'Resource' | 'Action' | 'ConditionValue'; conditionPath?: string[];
      replace: Array<{ from: string; to: HclExpr[] }> }
  | { kind: 'append-block'; afterAddress: string; resourceType: string; name: string; attributes: Array<{ name: string; value: string | boolean | { ref: string } }> }
  | { kind: 'policy-statement-split'; address; attribute: 'policy'; statementIndex: number; expect: { actions: string[] }; remove: string;   // 'iam:PassRole'
      add: { effect: 'Allow'; actions: string[]; resources: HclExpr[]; conditionFromOriginal: boolean } }

Parameter = { name, label, description, placeholder, kind, required, family?: 4 | 6, value?: string | string[], suggested?: boolean, suggestion?: { value; hclRef?; note }, error?: string }
Proposal  = { id, generator, target, rule: `FC-${number}` | 'hardening', closes: string[], summary, ops: Op[], textPlan: TextPlan[],
              parameters: Parameter[], status: 'needs-parameters' | 'ready', mode: 'diff' | 'snippet', modeReason?: ModeReason, text: string }
Mitigation   = { kind: 'hardening' | 'monitoring' | 'decoy'; text: string; ref: string; available: boolean; proposalId?: string }
ResidualStep = { key: string; kinds: EdgeKind[]; rule: string; fix: string; reason: string; why: 'guidance' | 'not-editable' | 'no-source' | 'not-splittable' | 'unsupported-finding'; mitigations: Mitigation[] }
FixPlan   = { selection, proposals: Proposal[], residual: ResidualStep[], conflicts: Conflict[], digest: string }      // digest: FNV-1a of sorted ops, parameter values, modes and rendered patch text
Validation = { status, canApprove, flags, warnings, planDigest, reachability, edges, minCut, exposedSensitivity, blastRadius, listedPaths, topRisk, requiredAccess }
Approval   = { approved: true; overridden: boolean; overriddenFlags: string[] } | { approved: false; reason: 'stale-validation' | 'flagged'; flags: string[] }
```

`ModeReason` = `not-found | ambiguous | module | indexed | not-editable | no-value`. The op rules (Requirement 1.4) are enforced in `apply.ts`: `json-set` throws `INVALID_PATCH` for a pointer shorter than `/Statement/<i>/<field>` or ending in `Effect`; `json-remove-item` only on `/Statement/<i>/Action`; `json-add-statement` only with the narrower-statement rules; `add-resource` must have a new address; there is no op that removes a resource.

### 3. Parameters (`parameters.ts`)

`PARAMETER_KINDS` maps kind to `{ validate(value, parameter): string | null }` (null = valid, else the rule text). Validators follow `remediation.md`: CIDR parsing is a small pure function (IPv4 dotted quad and prefix 0..32; IPv6 by splitting on `::` and groups; no regex trust for the address part), ARN grammar by splitting on `:` (six parts), wildcard check on the three restricted parts, `/*` allowed only as the final resource segment. `isHclSafe(value)` rejects the forbidden characters before any text use. `placeholderOf(name)` returns the `<UPPER_SNAKE>` string.
Suggestions (`suggestFor(ctx, generator, edge)`): the candidate list is computed from the plan resources and the scan graph (non-admin role = identity node without `iam:admin-equivalent`; non-jewel resource of the same service; excluding the edge target). One candidate gives a prefilled `value`, `suggested: true`, note "confirm this value"; several candidates give `suggestion` entries without a prefilled value (the UI shows them as choices); none gives `no-value`.
The value of a role ARN suggestion is the ARN the linker's `ArnContext` resolves for the role (the same function the linker uses), so it equals what the re-scan will match. `hclRef` is `<address>.arn`.

### 4. Generators (`fixes/*.ts`)

```ts
export interface GeneratorInput {
  ctx: RemediationContext;
  edge: Edge;                       // the graph edge being closed
  rule: FixEstimate;                // estimateFixCost(edge) result (FC id, fix, reason)
  source: EdgeSource;               // one source of the edge
  raw: RawResource;                 // resources.get(source.address)
  values: Readonly<Record<string, string | string[]>>;   // by parameter name
}
export type GeneratorResult = { ok: true; proposal: ProposalDraft } | { ok: false; why: 'not-editable' };
export interface FixGenerator {
  id: string;
  rules: readonly string[];          // FC ids; [] for hardening
  resourceTypes: readonly string[];
  parameters: readonly ParameterDecl[];
  applies(edge: Edge, ctx: RemediationContext): boolean;
  propose(input: GeneratorInput): GeneratorResult;   // pure
}
```

One module per generator; `fixes/index.ts` exports `FIX_GENERATORS` (descriptors without `propose` for the public API, `GENERATOR_IMPLS` internal) and `GUIDANCE_RULES` (FC-1, 2, 4, 9, 14, 15). The coverage test compares them with `FIX_RULES` and with the `remediation.md` table.

| Generator | `applies` | Ops | textPlan | Fails closed when |
| --- | --- | --- | --- | --- |
| `sg-restrict-cidr` | `network` edge from `internet`, rule FC-10 or FC-11, source in a security group or rule resource | inline: `set <path>.cidr_blocks` (world entry replaced by the CIDR) and `set <path>.ipv6_cidr_blocks` or `remove-item`; `aws_vpc_security_group_ingress_rule`: `set cidr_ipv4` / `cidr_ipv6`; `aws_security_group_rule`: `set cidr_blocks` | `replace-list-entry` (inline: `block: { name: 'ingress', match: { from_port, to_port, protocol } }`; standalone: no block) | the source entry is not world-open in the raw resource |
| `iam-scope-wildcard` | rule FC-5, FC-7 or FC-8, source has `statementIndex` | `json-set /Statement/<i>/Resource` (or `/Action`) with the entry replaced | `policy-statement` (`field: 'Resource'` or `'Action'`) | the statement at the index does not match the edge's action, or no entry matches the target |
| `iam-scope-passrole` | rule FC-6 | only `iam:PassRole` in the statement: `json-set /Statement/<i>/Resource` = the role ARN list; otherwise `json-remove-item /Statement/<i>/Action` (`iam:PassRole`) plus `json-add-statement` (`Allow`, `iam:PassRole`, the role ARNs, original `Condition`) | `policy-statement` (in place) or `policy-statement-split` | the statement at the index has no exact `iam:PassRole` entry (wildcard match: residual `not-splittable`), has `NotAction`/`NotResource`, or the editor cannot make the edit |
| `s3-public-access-block` | rule FC-12, `read` from `internet` to a bucket | existing block: `set` four flags; else `add-resource` | existing: `set-attribute` x4; else `append-block` after the bucket | the bucket has more than one block resource |
| `lambda-url-auth-iam` | rule FC-13, source attribute `authorization_type` on `aws_lambda_function_url` | `set authorization_type = 'AWS_IAM'` | `set-attribute` | the raw value is not `NONE` |
| `apigw-method-auth-iam` | rule FC-13, source in `aws_api_gateway_method` or `aws_apigatewayv2_route` | `set authorization` or `authorization_type` | `set-attribute` | the raw value is not `NONE` |
| `oidc-pin-sub` | rule FC-3, source `assume_role_policy` with a `...:sub` condition | `json-set /Statement/<i>/Condition/<op>/<key>` = `repo:<owner>/<repo>:ref:refs/heads/<branch>` | `policy-statement` (`field: 'ConditionValue'`) | the condition at the index is not the `sub` key named by `detail`, or its value holds no wildcard |
| `imdsv2-required` | `runs-as` edge from an `aws_instance` or launch template, not already `required` | `set metadata_options.0.http_tokens = 'required'` (or `set metadata_options = [{ http_tokens: 'required' }]` when absent) | `set-attribute` with `block: { name: 'metadata_options', createIfMissing: true }` | already `required` |

Statement and resource entry rules (`iam-scope-wildcard`, decision D1): the statement is the one at `source.statementIndex` in the parsed document. If any `Resource` entry that matches the edge target is a wildcard pattern (contains `*`), those entries are replaced. If the matching entries are the target's exact ARN, they are replaced too (the user asks to point the identity at another resource). Only when the `Resource` is already specific to something else and the `Action` pattern contains a wildcard that matches the edge's action, the `Action` entry is replaced (parameter `actions`, no suggestion). Replacement keeps the entries that do not match, adds the values once, and keeps list or string form (a one-element result stays a list if it was a list).
`oidc-pin-sub`: `repo` and `branch` have no suggestion. The new value replaces the whole condition value, even when it was a list; `StringLike` stays `StringLike`.
`iam-scope-wildcard` summaries list the other actions of the statement it narrows (its `Resource` change applies to all of them) and, for a managed policy, the number of attached identities. `iam-scope-passrole` summaries say which statement was split and list the actions that stayed.

### 5. Proposing (`propose.ts`)

```ts
proposeFixes(ctx, selection, values?) -> FixPlan
```
1. **Resolve the selection to steps.** `choke`: the entry of `ctx.scan.chokePoints.edges` with that key (else throw naming it). `fixSet`: `ctx.scan.minimalFixSet.steps`. `finding`: the node must exist and carry the finding (else throw); a supported finding is turned into the edges it feeds (`net:*`: the node's `internet` network edge; `iam:admin-equivalent`: the identity's outgoing `read`/`write`/`escalate` edges that rule FC-5 covers); any other finding becomes a residual entry `unsupported-finding` with its hardening text.
2. **Per step, per edge** (`ChokeStep.edgeIds` -> graph edges, sorted): `estimateFixCost(edge)` gives the FC rule. Candidate generators are those whose `rules` include it and whose `applies` is true, in registry order; the first that returns `ok` for a source wins for that source. Sources come from `ctx.edgeSources` through the node ids (`addressOf(nodeId) = id.slice(id.indexOf(':') + 1)`, checked against `ctx.resources`). Every source of the edge gets a proposal (a security group edge has one per rule); if any source of an edge yields no proposal, the whole step is residual with the reason (`not-editable`, `no-source` or `guidance`), because a step is closed only when all its edges are closed. Proposals already made for that step stay out of the plan when the step is residual: a half-fix is never offered as the fix of a step. (They remain visible as hardening mitigations only when they are `imdsv2-required`.)
3. **Parameters.** Values come from `values[proposal.id]`, then from the suggestion's prefill. Each is validated (`parameters.ts`); an invalid or missing required value gives `status: 'needs-parameters'`, `mode: 'snippet'`, `modeReason: 'no-value'` and the placeholder in `text`.
4. **Dedupe and conflicts.** Proposals with the same id merge (`closes` is the union). Two proposals with the same `(address, path or pointer)` and different ops are listed in `plan.conflicts` (both proposal ids and the attribute). Both stay in the plan so the user can see them, `validateFixes` refuses to run while `conflicts` is not empty (flag `unresolved-parameters` is not used for this: the result is `invalid-patch` with the conflict message), and the UI shows the conflict text and keeps Approve disabled.
5. **Text.** For each proposal, `renderPlan(textPlans, ctx.sourceFiles)` returns edits or a reason. All edits of a plan must come from the same file set without overlap; the first failure turns that proposal into `mode: 'snippet'` with its reason. The `text` field is the snippet in that case, or the proposal's hunk preview (the unified diff of its own edits).
6. **Order.** Proposals sort by `(step key order, generator id, address, attributePath, statementIndex)`; residual by step key. Output does not depend on `ctx.raw` order because every lookup is by address and every list is sorted.

`residual.ts` builds `mitigations`: first `hardening` entries (the rule's `fix` text; a vulnerability finding on the target gives the patch-the-image text; an `imdsv2-required` proposal for a `runs-as` edge from an instance gives `available: true` with `proposalId`), then `monitoring` (`ref: 'detection-coverage'`, `available: false`), then `decoy` (`ref: 'honeytoken'`, `available: false`).

### 6. Apply (`apply.ts`)

`applyOps(raw, ops): RawResource[]` deep-copies only the touched resources (structural sharing for the rest, so the input is never mutated and the copy is cheap), applies ops in a fixed order (sorted by `(address, path, op)`), and returns the list sorted as the input. `set`/`unset`/`add-item`/`remove-item` use the dotted path with numeric segments as list indexes, as `valueAt` does. `json-set` parses a string attribute (or uses the object), sets the pointer (RFC 6901 escapes `~0` and `~1`), and writes it back as a string with the same form (the plan's policy strings are canonical JSON). `add-resource` appends. An op that targets a missing address or path throws `GraphBuildError('INVALID_RESOURCE', ...)` naming it; `validateFixes` converts that into `invalid-patch`. `json-remove-item` removes the exact `Action` entry (case-insensitive) from the list at its pointer and throws if it would leave the list empty or the entry is absent; `json-add-statement` appends to `/Statement` (turning a single statement object into a list first) and throws unless the statement is `Allow` with no lone `*` in `Action` or `Resource` and no `NotAction` or `NotResource`.

### 7. Validation (`validate.ts`)

```ts
validateFixes(ctx, plan, options?: { perProposal?: boolean }) -> ValidationResult  // { combined, perProposal? }
approveFixes(plan, validation, options?: { override?: boolean }) -> Approval   // refuses a stale validation
validationIsCurrent(plan, validation) -> boolean
```
1. If a proposal is `needs-parameters` or the plan has conflicts, return `unresolved-parameters` without scanning.
2. `patched = applyOps(ctx.raw, plan.proposals.flatMap(ops))`; `linked = mapAndLink(patched, ctx.mapOptions)`; `after = scan({ resources: linked.resources, ...ctx.scanInput })` inside a try; an error becomes `invalid-patch` with the message.
3. Compare `ctx.scan` (before) and `after`:
   - `reach(r) = hopDistances(r.graph)`; `jewels(r) = listCrownJewels(r.graph, r.crownJewelPins)`; `jewelsBefore/After` = jewels in `reach`; `newlyReachable` = after minus before, sorted.
   - `edges.removed/added` from `edgeKey` sets.
   - `minCut`: `r.minimalFixSet.cost` and `.removesRequiredAccess`.
   - `exposedSensitivity`: sum over reachable jewels of node `sensitivity`, rounded to 4 decimals like the other analyses.
   - `blastRadius(r.graph, 'internet', { pins: r.crownJewelPins })` summary.
   - `requiredAccess`: for each triple of `ctx.scan.requiredAccess`: present before and missing after is `broken`.
   - `listedPaths`: `attackPaths.map((p) => p.nodes.join('>'))` before and after, and the set differences; `topRisk` = max `risk.score`.
4. Flags and warnings as in `remediation.md`: flags are `opens-path`, `breaks-required-access`, `unresolved-parameters`, `invalid-patch`; `adds-edge` goes to `warnings`. `status` is `flagged` when any flag, `ok` otherwise; `canApprove` is `flags.length === 0`. The result carries `planDigest = plan.digest`.
5. `perProposal`: repeat steps 2 to 4 for each proposal alone.
6. `approveFixes(plan, validation, options?)`: first `validationIsCurrent`; if not, `{ approved: false, reason: 'stale-validation' }` (also with `override`). Then `canApprove` gives `{ approved: true, overridden: false }`. With flags and `override: true` it gives `{ approved: true, overridden: true, overriddenFlags }` unless a flag is `unresolved-parameters` or `invalid-patch` (then `{ approved: false, flags }`). Without override and with flags: `{ approved: false, flags }`. Warnings never change the outcome.
7. Deterministic: all lists are sorted; no timestamps or random ids; `ctx.scan` is the same object for repeated calls.

Cost: one `mapAndLink` and one `scan` on the patched model (the before-scan is in the context). The BFS, blast radius and set comparisons are linear. The 500-node performance test measures `validateFixes` on the dense generated graph. `validationIsCurrent(plan, validation)` is `validation.planDigest === plan.digest` and nothing else; the digest itself is built in `propose.ts` (`ids.ts`: FNV-1a over a canonical JSON string of sorted ops, parameter values, modes, rendered diff files and snippets).

### 8. Text layer (`remediation/text/`)

**Lexer (`lexer.ts`).** One function `scan(text)` yields tokens with offsets: `{ kind: 'code' | 'string' | 'comment' | 'heredoc', start, end }` and keeps a stack for `${ ... }` interpolation inside strings (a string ends at its closing quote at interpolation depth 0). Rules: `"` starts a string (`\"` and `\\` escape; `$${` and `%%{` are literal); `#` and `//` start a comment to the end of the line; `/*` to `*/`; `<<IDENT` or `<<-IDENT` followed by end of line starts a heredoc that ends at a line whose trimmed text (for `<<-`) or exact text equals `IDENT`. Everything else is code. Offsets are into the original string; CRLF is just another character, line starts are computed from `\n`.

**Locator (`hcl-block.ts`).** `locateResourceBlock(text, type, name)`: walk `code` tokens at brace depth 0 looking for the identifier `resource` followed by two string tokens whose unquoted contents equal `type` and `name`, then `{`; the block ends at the matching `}` (brace counting over `code` tokens only). Returns `{ start, bodyStart, end, startLine, endLine }` or `null`. Several matches across the Source Files give `ambiguous`; `count` or `for_each` as a top-level attribute of the block gives `indexed`; an address starting with `module.` gives `module` without searching.
Editors work on the block body with the same lexer and a depth counter for `{ [ (`:
- `findAttribute(body, name)`: a `name =` at depth 0 of the body, returns the value range (up to the end of the expression: balanced brackets, then the line end).
- `findNestedBlocks(body, name)`: `name {` blocks at depth 0, each with its body range (for `ingress`, `metadata_options`); `matchBlock(blocks, { from_port, to_port, protocol })` reads the plain attributes of each candidate and keeps those that equal; exactly one is required, and its `cidr_blocks` must contain the world entry from the plan.
- `replaceListEntry(valueRange, from, to)`: inside a `[ ... ]` the string token equal to `from`; exactly one required; replaced by the new expression(s) or removed together with its separating comma.
- `setAttribute(...)`: replaces the value range, or inserts `name = value` as a new line after the last attribute of the body (or block) with the indentation of its neighbours and the file's line ending.

**Statement navigation (`policy-edit.ts`).** `locateStatements(body, attribute)`: find the attribute, then the `jsonencode(` call or the heredoc; inside it the object literal; inside that the `Statement` key (`Statement =` in HCL objects, `"Statement":` in JSON); the list `[ ... ]`; its top-level `{ ... }` entries are the statements, indexed in order. A statement can be a single object (not a list): index 0 only. `readStatement(range)` extracts `Action`, `Resource` and `Condition` string tokens for the check; `editField(range, field, replace)` replaces string tokens inside the field value (string form or list form). Keys can be `Action = ...`, `"Action" = ...` or `"Action": ...`. Anything the navigator does not understand (a variable, a `data.aws_iam_policy_document`, a function other than `jsonencode`, a `for` expression, templatefile) returns `not-editable`.
The check before every statement edit: the statement holds at least one of `expect.actions` (case-insensitive) or the `expect.conditionKey`; and every `replace.from` string occurs exactly once in the field.

**Render plan (`render-plan.ts`).** `renderPlan(plans, files)` resolves `address` (`type.name`) to the block (search all files; exactly one), runs the editor for each plan, and returns `TextEdit[] = { file, start, end, replacement }` or `{ reason }`. Edits of one file are sorted by offset and checked for overlap (overlap gives `not-editable`). `HclExpr` renders as `"<literal>"` (safe by `isHclSafe`) or the bare reference; inside a JSON heredoc as `"${<ref>}"`. `append-block` text is generated from the plan (`resource "aws_s3_bucket_public_access_block" "<name>" { bucket = aws_s3_bucket.<x>.id; block_public_acls = true; ... }`, the name is `<bucketName>`, or `<bucketName>_access_block` when taken) and inserted after the bucket block with one blank line, using the file's line ending. Edits at the same offset (several appended statements, several proposals appending to one `Statement` list) are ordered by statement index, then proposal id, so the output is deterministic. A `policy-statement-split` plan produces two edits: remove the `iam:PassRole` string entry (with its separating comma) from the original statement's `Action` list, and insert the new statement object text just before the closing bracket of the `Statement` list, with the indentation and line ending of its neighbours; the new object's `Condition` is the original statement's `Condition` text copied verbatim. When the original `Action` is a plain string, no split is planned (the generator used the in-place `Resource` replacement).

**Diff (`unified-diff.ts`).** `renderUnifiedDiff(files: Array<{ name, before, after }>)`: for each changed file, a Myers O(ND) line diff on `split('\n')` (the `\r` stays in the line, so CRLF files keep their endings), hunks with 3 lines of context, adjacent hunks merged when the context overlaps, `@@ -a,b +c,d @@`, and `\ No newline at end of file` when needed. Files sorted by name with `compareStrings`. The output starts with the preamble lines `# Proposed fix for review. Do not apply to a live account without review.` and, for an overridden approval, `# Approved with override: <flags>`. A small test-side applier checks that applying the diff to `before` gives `after`.

**Snippet (`snippet.ts`).** `renderSnippet(proposal, patchedResource)`: the label `apply this to <address> in your Terraform`, then the HCL of the replaced part: an attribute line, a nested block, a whole statement printed as an HCL object (`{ Effect = "Allow", Action = ..., Resource = <expr> }`, keys unquoted when they are identifiers, deterministic order = the original key order), or the new resource block. `hclRef` values print as references, placeholders as `<UPPER_SNAKE>`.

**Patch (`patch.ts`).** `renderPatch(plan, ctx, approval?)` returns `{ diff: { name: 'remediation.diff', text } | null, snippets: { name: 'remediation.txt', text } | null, files: Array<{ file, before, after }>, patched: RawResource[] }`. `diff` has every diff-mode proposal; `snippets` has every snippet-mode proposal (one section per address). The file names the UI downloads add the session label.

### 9. Context (`context.ts`) and plan source

```ts
interface RemediationContext {
  raw: readonly RawResource[];
  resources: ReadonlyMap<string, RawResource>;
  edgeSources: EdgeSources; findingSources: EdgeSources;
  scan: AnalyzedScanResult;               // the scan before
  scanInput: { crownJewelPins: string[]; requiredAccess: RequiredAccess[]; options: ScanOptions };
  mapOptions: MapAndLinkOptions;           // same options the loader used, so before and after agree
  sourceFiles: ReadonlyArray<{ name: string; text: string }>;
  arnContext: ArnContext;
}
buildRemediationContext({ raw, mapResult, scan, scanInput, mapOptions, sourceFiles }) -> RemediationContext
```
`terraformPlanSource.load` gets one additive field on `PlanSourceResult`: `remediation?: { raw, edgeSources, findingSources, mapOptions }`, filled from the `loadPlanResources` and `mapAndLink` it already calls. The `ResourceSource` interface and existing consumers do not change. The context is an in-memory object; nothing is serialized.

### 10. Public API (`index.ts` additions)

`buildRemediationContext`, `proposeFixes`, `applyOps`, `validateFixes`, `approveFixes`, `renderPatch`, `FIX_GENERATORS`, `GUIDANCE_RULES`, `locateResourceBlock`, `renderUnifiedDiff`, `PARAMETER_KINDS`, the schemas and types, and `EdgeSource` types.

### 11. Analyst view (`apps/web/src/analyst/`)

- `fix.ts`: thin wrapper like `blast.ts`. It calls `proposeFixes`, `validateFixes`, `approveFixes`, `renderPatch` with the session's context and returns engine objects untouched.
- `load.ts`: `ScanSession` gets `remediation: RemediationContext | null`, built in `loadPlan` from `terraformPlanSource.load(...).remediation` and `LoadOptions.sourceFiles`. `attachSourceFiles(session, files)` rebuilds the context (no rescan) when the user adds `.tf` files. `houses.ts` bundles `main.tf` through the same `@fixtures` alias as `plan.json` (`?raw` import or webpack `asset/source`; the fixture file itself is unchanged).
- `state.ts`: `Tab` adds `'fix'`; `State.fix: FixState | null`, `FixState = { selection, values, validation: ValidationResult | null, approval: Approval | null, marks: { removedEdgeIds: ReadonlySet<string> } }`; actions `fix-start`, `fix-set-value` (clears `validation` and `approval`), `fix-check` (stores the validation), `fix-approve`, `fix-reset`. `load-ok` clears `fix`. Marks live in state so `GraphView` can read them. State never compares digests; it stores what the engine returns.
- `FixTab.tsx` (container): computes `plan = proposeFixes(...)` with `useMemo` on `(session, selection, values)` (no scan). It renders `ProposalCard` per proposal (summary, rule, mode and reason, `PatchViewer`, `ParameterInput`s), `ResidualList`, and the buttons "Check fix", Approve, "Approve anyway", Download patch, Reset. "Check fix" calls `validateFixes(ctx, plan)` once and stores the result in `FixState.validation`. Approve is enabled only when `validationIsCurrent(plan, validation)` (an engine function) and the validation has no flags; the preview (flags, warnings, jewels closed) shows next to the button, marked "out of date, check again" when the validation is not current. Approve calls `approveFixes(plan, validation)`; "Approve anyway" calls it with `{ override: true }` and is enabled only for a current flagged validation whose flags can be overridden.
- `PatchViewer.tsx`: renders the engine's diff or snippet text split into lines as plain text with the `+` and `-` characters and a `<pre>`; added and removed lines get a bold weight and the `text` / `critical` tokens as secondary cues.
- `ParameterInput.tsx`: label, description, input prefilled with the value, "suggested, confirm this value" note, suggestions as a list of buttons that fill the input, and the engine's `error` as text with `aria-describedby`.
- `ResidualList.tsx`: step key, rule, fix, reason, mitigations as a list ("planned" shown as text on the unavailable ones).
- `BeforeAfterCard.tsx`: numbers from the validation, listed paths with the removed ones struck through (`<del>`) and the word "removed", "newly listed" and `newlyReachable` as lists, the `adds-edge` warning with the added edges as text, required access result.
- `EdgeDetails.tsx`: "Fix this" button on a choke point edge (`session.chokeByEdgeId`) sets `fix` and the tab. `Inspector.tsx`: fourth tab "Fix".
- `GraphView.tsx`: prop `ghostEdgeIds`; an effect adds the class `ghost` to those edges and removes it on reset. `graph-style.ts`: `edge.ghost` gets `line-style: dashed` and `line-opacity: REMOVED_EDGE_OPACITY`; `tokens.ts` adds `REMOVED_EDGE_OPACITY = 0.35` (tokens test compares it with `game-design.md`, which already lists it). The e2e hook gains `ghostEdgeCount()`; the existing hook guard is unchanged.
- `download.ts`: builds a `Blob` from the `renderPatch` text and triggers a download with an anchor; no network.
- Static test: no graph traversal, no diff text built from graph data, no risk arithmetic, and no Halloween names under `src/analyst` (extends `wording.test.ts`).
- Upload: the existing `readUpload` is used for `.tf` files (size limit and in-memory only); a small "Add Terraform files" input in the top bar next to the plan upload.

## Data Models

All shapes are in section 2 and in `remediation.md`. `Validation`, `Approval` and `FixPlan` have zod schemas so a test can check that a result round-trips through JSON (the e2e test serializes the engine result next to the UI's).

## Error Handling

- Unknown selection (a key or finding that is not in the scan): `GraphBuildError('INVALID_RESOURCE', ...)` naming it; the UI only offers selections that exist.
- Invalid parameter: shown as `parameter.error`, never thrown.
- Text edit failure: snippet mode with `modeReason`, never thrown.
- Patched model fails to map or scan: flag `invalid-patch` with the message.
- Internal invariant failures (an op that violates the op rules, a diff that does not apply in the engine's own self-check) throw a plain `Error` naming the invariant; tests cover that they never occur for generated input.
- Plan, file and parameter strings are plain text in the UI.

## Testing Strategy

Engine (`packages/engine/test/remediation/`):
- `sources.test.ts`: for each house, every `read`, `write`, `invoke`, `escalate`, `pass-role`, `assume` edge from a statement, every SG exposure, function URL, API method, bucket exposure and OIDC trust has at least one source; the expected list of edges without a source is the guidance-only kinds; determinism under permuted resources; `PolicyStatement.origin` indexes match the document.
- `hcl-lexer.test.ts`, `hcl-block.test.ts`, `policy-edit.test.ts`: strings with braces, `${ }` with nested strings, `$${`, comments with braces, heredocs (`<<` and `<<-`), CRLF, nested blocks, `count` and `for_each` detection, same type with different names, two files with the same resource (ambiguous), the three Asylum policies, the OIDC trust of the Possessed Lab, JSON heredoc.
- `unified-diff.test.ts` with the test-side applier: CRLF, no trailing newline, multiple hunks, merged hunks, two files.
- One file per generator (`fixes/<id>.test.ts`): handled target, near misses (wrong type, already fixed, statement mismatch, unknown value), exact ops, textPlan, idempotence, and for each house that uses it the diff against the real `main.tf`.
- `parameters.test.ts`: every validator, accepted and rejected examples (world CIDR, `0.0.0.0/0` as `10.0.0.0/0` check, IPv6, ARN wildcard cases, injection characters), suggestions (one, several, none).
- `propose.test.ts`: selections (`choke`, `fixSet`, `finding`), unknown selection errors, one proposal per SG rule, step with parallel kinds, residual reasons, dedupe and conflicts, order independence.
- `validate.test.ts`: flags one by one (a fix that opens a path by naming a reachable role; broken required access; invalid patch; unresolved parameters), the `adds-edge` warning that does not block, override rules, no-op, determinism, no input mutation, a step closed with its jewels leaving `jewelsAfter`; approval: validate then approve succeeds; edit a parameter then approve is refused `stale-validation` (also with override); re-validate then approve succeeds; a fix set whose second proposal value changed is refused; per-proposal validation never approves the set; `validationIsCurrent`.
- `fixes/iam-scope-passrole.test.ts` (split): PassRole alone is replaced in place; PassRole with `lambda:CreateFunction` on `*` is split, and `lambda:CreateFunction` keeps `*` in the ops, in the diff text and in the re-scanned graph (the dependent edge is still derived); `Condition` copied to the new statement; `iam:*` or `*` as the action is residual `not-splittable`; `NotAction` is residual; two PassRole statements in one policy give two splits with stable indexes (statements are appended); property: for generated statements, every action other than `iam:PassRole` keeps its resources and conditions.
- `generator-coverage.test.ts`: `FIX_RULES` vs generators and guidance list; `remediation.md` table vs code descriptors.
- `houses-remediation.test.ts` (Requirement 10) with the test parameter table; the Asylum demo gate (Requirement 5.10) as a separate named test.
- `properties/remediation.properties.test.ts` (fast-check, `NUM_RUNS` 100+, seed printed): properties 12 to 16, diff applies, locator invariance under insertions. `arbRawCloud` in `test/properties/remediation-generators.ts`: small clouds (at most about 12 resources) of the supported types with internet exposure and wildcards, no `requiredAccess`; a helper fills parameters from suggestions or a valid generated value.
- Performance: the dense 500-node test adds `validateFixes` for one fix inside 3 s (best of 3) and `buildRemediationContext` negligible.
- Parser tests: the unit and snapshot updates for `origin` and edge sources.
- Node-only import scan over `remediation/`; `analysis/` and `parsers/` do not import `remediation/`.

Web (`apps/web`): `state.test.ts` (fix actions, `load-ok` clears), `tokens.test.ts` (`REMOVED_EDGE_OPACITY`), `fix.test.ts` (wrapper returns engine objects), component tests for `FixTab`, `PatchViewer` (a diff line like `+<img onerror=...>` renders as text), `ParameterInput` (prefill, mark, error), `BeforeAfterCard` (numbers equal the engine result passed in), `ResidualList`, `EdgeDetails` Fix button; download test (Blob content equals `renderPatch` text); static wording and traversal test extended. Plus: `state.test.ts` proves `fix-set-value` and `fix-start` clear the validation and `fix-check` stores it; a `FixTab` component test proves Approve is disabled with no validation, disabled with a stale one, enabled with a current passing one, and that a warning (`adds-edge`) alone leaves it enabled.
Playwright (`e2e/remediation.spec.ts`): Requirement 12 on the Asylum with the engine run inside the test from the fixture files: Approve disabled before "Check fix"; check; Approve; editing a parameter disables Approve with "out of date, check again" until re-checked; ghost edge count through the hook; download compared byte for byte with the engine's patch; flagged value and "Approve anyway" (also disabled while stale).

## Demo fix gate (Requirement 5.10)

Order of work in the tasks: the lexer, locator and policy editor come before the generators that depend on them, and the Asylum demo test is written as soon as `iam-scope-passrole` exists. The gate is passed when all of these hold: the editor unit tests on the three Asylum policies pass; the split editor passes its unit tests (single-action statement edited in place; PassRole with other actions split; list and string `Action`; `Condition` copied; statement as a single object; JSON heredoc); the generated-block properties (comments, strings, heredocs, CRLF inserted around the statement) pass 100+ runs on at least 5 repeated runs; the Asylum diff applies and the text contains the engine's op values; and a mutation of the statement index (off by one) makes the editor refuse (`not-editable`) instead of editing. If any fails and cannot be fixed with a small change, the PassRole proposal falls back to a snippet (`not-editable`), the demo fix switches to `lambda-url-auth-iam`, the e2e test follows, and the user is told what failed. The Asylum policy `fn_escalate` has PassRole alone in its first statement, so the demo needs only the in-place replacement; the split path is proven by its own tests and does not gate the demo unless the demo statement turns out to need it.

## Risks and notes

- **Linker recording touches many sites.** The recorder call is added next to each `addRelationship` and `addInbound` that matters; an omitted site gives a residual step with `no-source` (safe), caught by the sources test for the three houses. The parser snapshots must show no node or edge change.
- **Set ordering of `ingress`.** Content matching can be ambiguous when two blocks differ only in attributes the matcher does not read (description); the matcher also compares `description` when present, and an ambiguity is a snippet, never a guess.
- **`iam-scope-wildcard` target choice** is the weakest generator: the right resource is a user decision. It always shows its summary, its parameters and the validation result before Approve, and has no prefill when more than one candidate exists.
- **Prefilled PassRole value.** A suggested role that other roles can use to reach more (a role that trusts a service the actor can create resources for) is caught by validation as `opens-path` (blocking) or `adds-edge` (a warning); the demo works because the Asylum has one non-admin role and the linker skips self edges. The user still runs "Check fix" before Approve, so a changed value is always validated.
- **Validation cost** is one scan; on a very large upload it blocks the tab for the scan time (inside the 3 second budget for 500 resources). A web worker is a possible follow-up and is not in this spec.
- **Property 13 scope.** The min cut cost monotonicity holds for clouds without `requiredAccess` (with it, the cut can switch to a costlier cut that avoids required steps); the generator of clouds says so in a comment, and the fixture tests check required access directly.

## Revisions after implementation

`coverage.md` in this folder maps every requirement to its test and lists what was not built. In short:

- **Validation compares reachability, not path lists** (steering `remediation.md`). It needs no path cap, stays fast on a 500-node graph, and the exposed sensitivity before and after is the exact, monotone "risk change" number. Listed paths are display only.
- **Eight generators** exist: `sg-restrict-cidr`, `iam-scope-wildcard`, `iam-scope-passrole`, `s3-public-access-block`, `lambda-url-auth-iam`, `apigw-method-auth-iam`, `oidc-pin-sub`, `imdsv2-required`. HTTP API routes and launch templates are not parsed, so they have none. Two more families were added by later specs: visibility generators (`detection-coverage`) and `decoy-secret` (`lantern-traps`), with `category: 'fix' | 'hardening' | 'decoy'`.
- **Selections** are `choke`, `fixSet`, `visibility` and `decoy`. The `finding` selection (task 10.6) was not built.
- **Diff mode** works for single-statement edits. The PassRole split is shown as a snippet (task 4.6 not built), and an uploaded plan gets snippets only because the "Add Terraform files" input (task 7.6) was not built. The three houses bundle their `main.tf`.
- **Requirement 12.4 changed:** the admin-role PassRole value is not flagged by the engine (no new node becomes reachable), so the flagged scenario in Playwright is the Manor required-access break.
- **Approval needs a current validation** (`planDigest`), and an overridden approval is marked in the result and the diff header.
- **Properties 12 to 16** are covered by example tests on the houses and by `choke-points-fixes.test.ts`, not by generated clouds (task 10.8 deferred). The text layer has its own property test (`remediation-text.properties.test.ts`).
- **`rescanFixed`** shares one function with `validateFixes` and is exported so the maze can ask the engine instead of copying the re-scan.
- **Test note:** the full engine run once reported a vitest worker RPC timeout caused by the slow `graph.properties.test.ts` (unchanged file, about 62 s on the slow machine). The suite without it ran clean.
