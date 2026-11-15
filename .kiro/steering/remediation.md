---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/remediation/**", "packages/engine/test/remediation/**", "apps/web/src/analyst/**", ".kiro/specs/remediation-loop/**"]
---

# Remediation loop (shared values)

Detect, Trace, Defend, Validate. Every module, test and UI of the `remediation-loop` spec uses exactly these values. Fix cost rules (FC-1 to FC-15) and the fix rules are in `security-rules.md`; safety rules are in `safety.md` (nothing is applied to a cloud, nothing is deleted). Change a value here first. Code: each value lives in one module under `packages/engine/src/remediation/` and nothing else restates it.

## Vocabulary
- **Fix generator**: a pure function `(context, target, values) -> FixProposal | null` in `remediation/fixes/<id>.ts`. Same input, same output. No I/O, no text editing (text is produced by the renderers).
- **Fix proposal**: what a generator returns: generator id, target address, `ops` (edits to `RawResource` attributes), `textPlan` (declarative description of the same edit for the `.tf` renderer), declared `parameters`, the human text, and the FC rule it answers.
- **Patch ops**: the only way a fix changes the model: `set`, `unset`, `add-item`, `remove-item` on a dotted attribute path of one `RawResource`; `json-set` on a JSON pointer inside a policy attribute (string or object); `add-resource` (a new `RawResource` such as a public access block). There is no op that deletes a resource. Two ops exist only for the PassRole split: `json-remove-item` (removes one exact entry from a statement's `Action` list, pointer `/Statement/<i>/Action`) and `json-add-statement` (appends one statement to `/Statement`). `json-add-statement` accepts only `Effect: Allow` with `Action` entries and `Resource` entries that contain no lone `*` (it can only add a narrower permission than the one it was split from), and it copies the original statement's `Condition`. `json-set` may not target a `Statement` entry itself or `Effect`; `json-remove-item` may not empty an `Action` list. A statement is never removed or flipped.
- **Patched model**: `RawResource[]` with the ops applied (a copy; the input is never mutated).
- **Output mode**: `diff` (the `.tf` source is available, the block was located and the edit is unambiguous) or `snippet` (otherwise). The patched model is produced in both modes.
- **Validation**: apply the ops to `RawResource` attributes, run `mapAndLink` and `scan` again, and compare with the scan before. The graph is never edited directly.
- **Edge source**: where a graph edge comes from in the Terraform model: `{ address, attributePath, statementIndex?, detail? }`. Recorded by the linker as a side map (below), never stored in the graph.
- **Residual step**: a step of the selection that no generator can close. It is reported with mitigations; it is never hidden and never claimed closed.

## Fix generators and the cost rules they answer
Every FC rule in `fix-cost.ts` is `generated` (at least one generator) or `guidance` (text only, no patch, with the reason). A test fails when a rule has neither. A generator never has a cost of its own: the FC rule of the edge it closes gives the cost.

| Generator id | Answers | Target resource type | Change | Parameters |
| --- | --- | --- | --- | --- |
| `sg-restrict-cidr` | FC-10, FC-11 | `aws_security_group` (inline `ingress`), `aws_vpc_security_group_ingress_rule`, `aws_security_group_rule` | One proposal per world-open rule that feeds the edge: replace its `0.0.0.0/0` with the given IPv4 CIDR; a `::/0` entry is removed when the rule keeps another source, else replaced by the given IPv6 CIDR | `cidr` (required; family follows the entry) |
| `iam-scope-wildcard` | FC-5, FC-7, FC-8 | `aws_iam_role_policy`, `aws_iam_policy` (the types the parser reads statements from) | In the one statement that creates the edge, replace the `Resource` entry (wildcard or the target's own ARN) with the resource the identity should keep, or the `Action` wildcard with an action list | `resources` or `actions` (required; `suggested` value when the plan has one) |
| `iam-scope-passrole` | FC-6 | same as above | Split: remove `iam:PassRole` from the original statement (all its other actions stay exactly as they were, on the same resources) and append a new statement with only `iam:PassRole` on the named role ARNs. When the statement holds only `iam:PassRole`, its `Resource` is replaced in place. When `iam:PassRole` is matched by a wildcard action pattern (`iam:*`, `*`, `iam:Pass*`), a split is impossible without a deny, and the step is residual (`not-splittable`) | `roleArns` (required; `suggested` value when the plan has one) |
| `s3-public-access-block` | FC-12 | `aws_s3_bucket` | Add `aws_s3_bucket_public_access_block` (all four flags true) for the bucket, or set the four flags to true on an existing one | none |
| `lambda-url-auth-iam` | FC-13 | `aws_lambda_function_url` | `authorization_type = "AWS_IAM"` | none |
| `apigw-method-auth-iam` | FC-13 | `aws_api_gateway_method` | `authorization = "AWS_IAM"` (HTTP API routes, `aws_apigatewayv2_route`, are not parsed by the engine yet, so they have no generator) | none |
| `oidc-pin-sub` | FC-3 | `aws_iam_role` (assume role policy) | In the trust statement, replace the wildcard `sub` value with `repo:<owner>/<repo>:ref:refs/heads/<branch>` | `repo` (required), `branch` (required) |
| `imdsv2-required` | none (hardening) | `aws_instance` | `metadata_options.http_tokens = "required"` (launch templates are not parsed yet) | none |

`guidance` rules: FC-1 (replace the role), FC-2 (remove the stored credential), FC-4 (change a role-to-role trust), FC-9 (detach the backend), FC-14 (restrict to the caller's security group) and FC-15 (unknown shape). The step becomes a residual step carrying the rule's `fix` and `reason` text.

`imdsv2-required` is hardening: it lowers the weight of a `runs-as` edge (1 to 3) and the path score, but removes no edge, so it never closes a path, never counts as closing a residual step, and is not part of a minimal fix set. It is offered as a mitigation of a residual step whose `runs-as` edge starts at an instance without IMDSv2.

## Residual steps and mitigations
Residual replaces the word "unfixable": a step with no generator is a risk that stays, with ways to reduce it. Each residual step lists `mitigations` in this order (each `{ kind, text, ref, available }`):
1. `hardening`: derived from the step's own findings and rule, text only unless a generator exists. Examples: a vulnerability finding on the target gives "patch the container image or package (finding <id>)"; a `runs-as` edge from an instance without IMDSv2 gives the `imdsv2-required` proposal (`available: true`, `ref` = generator id). The rule's own `fix` text is always the first hardening entry.
2. `monitoring`: `ref: 'detection-coverage'`, `available: false`, text "Monitor this step (planned: detection coverage)". Links to the future detection-coverage spec.
3. `decoy`: `ref: 'honeytoken'`, `available: false`, text "Place a decoy on this step (planned: decoy traps)". Links to the future honeytoken spec.
`available: false` entries are shown as plain text with the word "planned"; nothing in the engine acts on them. Halloween names for them live only in docs and the UI theme.

## Parameters
A fix that needs a value the engine cannot know declares parameters: `{ name, label, description, placeholder, kind, required, suggestion? }`.
- `kind` is one of `cidr`, `arn`, `role-arn`, `repo`, `branch`, `string-list`. Each kind has one validator in `remediation/parameters.ts`.
- **Suggestion**: `{ value, hclRef?, note }`, derived from the plan (never from a model or the network): `iam-scope-passrole`: the non-admin roles of the plan (prefilled only when exactly one); `iam-scope-wildcard`: a plan resource of the same service that is not a crown jewel and not the edge target (prefilled only when exactly one, else none). `value` is the resolved ARN; `hclRef` (the Terraform reference, for example `aws_iam_role.fn.arn`) is carried for display only: a diff or snippet for a policy document writes the LITERAL ARN, because a reference inside `jsonencode` makes the whole policy unknown at plan time and hides it from the scanner (the same reason the fixtures use literal ARNs). The account id of a synthesized ARN is the plan's account when known, else the default account, and the note says to confirm it. `note` is the text "confirm this value".
- **Prefill**: the UI shows the suggestion in the input, visibly marked and editable. A prefilled value counts as supplied (the proposal is `ready`), nothing is applied until the user approves, and the engine marks the parameter `suggested: true` in the plan and the validation. When a required parameter has no suggestion and no value, the proposal is `needs-parameters`, in snippet mode with reason `no-value`, and shows the placeholder.
- Placeholders are written `<UPPER_SNAKE>` (`<OFFICE_CIDR>`, `<REPO_OWNER>/<REPO_NAME>`, `<ROLE_ARN>`, `<RESOURCE_ARN>`, `<BRANCH>`). A proposal that still contains a placeholder has status `needs-parameters`: it can be shown and downloaded as a draft, but not validated or approved.
- Validators: `cidr` must parse as IPv4 or IPv6 CIDR of the family the entry needs, must not be `0.0.0.0/0` or `::/0`, prefix length at least 8 (IPv4) or 32 (IPv6). `role-arn` is `arn:aws:iam::<12 digits>:role/<path-and-name>`, no wildcard. `arn` is `arn:<partition>:<service>:<region>:<account>:<resource>`; a `*` is allowed only as the last segment `/*` of the resource part, never in the service, region or account parts, and never alone. `string-list` is a list of values of the kind named in the parameter (`resources` is a list of `arn`, `roleArns` a list of `role-arn`, `actions` a list of `<service>:<Action>` names without a lone `*`). `repo` is `<owner>/<name>` with `[A-Za-z0-9._-]`, no `*`. `branch` is `[A-Za-z0-9._/-]+`, no `*`.
- Values are plain data. They are validated, never executed, and they are inserted into HCL only after a check that rejects `"`, `\`, backtick, newline, `${` and `%{`. A rejected value is a validation error shown next to the input. A `hclRef` is only ever produced by the engine from a plan address, never typed by the user.

## Edge sources (the linker side map)
`mapAndLink` returns `edgeSources`, recorded by the linker where it creates each relationship (not in the graph, not in the node or edge schema): a map from `"<fromAddress>|<kind>|<toAddress>"` (`internet` as the from address of inbound exposure) to a sorted list of `EdgeSource`. `findingSources` has the same shape for `net:admin-port-open:<port>`, `net:all-ports-open` and `iam:admin-equivalent`, keyed `"<address>|<finding>"`.
`EdgeSource` = `{ address, attributePath, statementIndex?, detail? }`: `address` is the resource that holds the attribute (the policy resource, not the role it is attached to); `attributePath` is dotted (`ingress.2`, `policy`, `assume_role_policy`, `authorization_type`, `acl`); `statementIndex` is the position in the policy document's `Statement` array; `detail` carries the condition key for trust edges. To make `statementIndex` available, `PolicyStatement` gets an optional `origin: { attribute, index }` set by the policy parser. Several sources per edge are normal (several statements or rules).
A graph edge is resolved to sources through its node ids: the address is the node id without its `<type>:` prefix.

## Validation result (one shape for all selections)
Fields: `status` (`ok` | `flagged` | `invalid`), `canApprove`, `flags`, `warnings`, `planDigest`, `reachability`, `edges`, `minCut`, `exposedSensitivity`, `blastRadius`, `listedPaths` (display only), `topRisk` (display only), `requiredAccess`.
- **No path enumeration.** Validation compares reachability, not path lists, so it needs no path cap and stays fast on a 500-node graph.
- **Reachability** (BFS from `internet` over every edge, `hopDistances`): `jewelsBefore` and `jewelsAfter` (crown jewels reachable), `jewelsClosed` (before minus after), `newlyReachable` (nodes reachable after and not before, sorted by id; this defines `opens-path`), `reachableBefore` and `reachableAfter` (counts).
- **Edges**: `removed` and `added` (`edgeKey` lists, `from|kind|to`). The UI ghosts `removed` edges on the current graph.
- **Min cut**: `minimalFixSet.cost` of the scan before and after (the cheapest way left to cut every route), plus `removesRequiredAccess` after.
- **Exposed sensitivity**: the sum of `sensitivity` over the reachable crown jewels, before and after. It is the "risk change" number that is exact and monotone; path scores are not used for any decision.
- **Blast radius**: `blastRadius` of `internet` before and after: `nodeCount`, `crownJewelCount`, `totalSensitivity`.
- **Listed paths (display only)**: the scan's top-k paths (`kPathsPerJewel`) before and after as node sequences (`nodes.join('>')`, never the `P<n>` id): `before`, `after`, `removed` (listed before, not after), `added` (listed after, not before; may be a path that was hidden by the limit, labelled "newly listed", never "opened"). `topRisk`: the highest `risk.score` among the listed paths before and after. These two never decide a flag.
- **Warnings** (shown, never block approval): `adds-edge` (`edges.added` is not empty; the card lists the edges). A warning is not a flag and is never part of an override.
- **Flags** (a flag blocks approval unless overridden): `opens-path` (`newlyReachable` is not empty), `breaks-required-access` (a required triple present before and missing after), `unresolved-parameters` (validation does not run), `invalid-patch` (the patched model fails `mapAndLink` or `scan`; message attached). A fix that closes nothing (hardening, no-op) has no flag.
- **Approval needs a current validation.** Validation runs on request (browsing a selection never scans). Every plan has a `digest`: a hash of its sorted ops, its parameter values, its modes and its rendered patch text (diff files and snippets). A validation carries the `planDigest` it was run on. `approveFixes` refuses (`reason: 'stale-validation'`) unless `validation.planDigest === plan.digest`, so any parameter edit, source file change or selection change invalidates the check. For a fix set the validation that counts is the one of the combined plan; per-proposal validations never approve anything.
- **Override**: `canApprove` is false while any flag is set. The user may approve a flagged result only with an explicit override (a separate action, never the default). An overridden approval is marked `overridden: true` in the result and in the `.diff` header comment, with the flags that were overridden. `unresolved-parameters` and `invalid-patch` can never be overridden.
- **No-op patch**: a proposal with no ops reports no removed or added edge, nothing newly reachable, every delta 0, status `ok`.
- **Determinism**: same model, same proposal, same values give a deep-equal result, key order and array order included.

## Fix-all and selections
- Selections: `choke` (one entry of `chokePoints.edges`), `fixSet` (every step of `minimalFixSet`), `finding` (a node id plus `net:admin-port-open:<port>`, `net:all-ports-open` or `iam:admin-equivalent`). Any other finding gives a residual entry with its hardening text.
- A step with several parallel edge kinds needs one set of proposals per kind, because closing the step closes every kind. Two proposals that edit the same attribute of the same resource are merged by the generator that owns the attribute, or rejected with a conflict message; they are never applied twice. The set is validated once, and each proposal also has its own validation. Result order does not depend on selection order.
- A fix-all result with residual steps never claims "no route remains": it reports `jewelsAfter` and lists the residual steps.

## Diff mode and snippet mode
- Block locator: a small lexer that finds top-level `resource "<type>" "<name>" {` in a `.tf` text and returns the block range by brace counting that skips strings (with `${ }` interpolation), `#`, `//` and `/* */` comments and heredocs. It is NOT an HCL parser. It never changes text outside the block.
- Diff mode needs exactly one match in the uploaded `.tf` files and an edit the editors can make with a check (below). Otherwise it falls back to snippet mode with a reason code: `not-found`, `ambiguous`, `module`, `indexed`, `not-editable`, `no-value`.
- Editors fail closed: a statement is edited only when its position (`statementIndex`) holds the action or condition key the edge source names. A mismatch is `not-editable`, never a guess.
- Diff format: unified diff, `--- a/<file>` and `+++ b/<file>`, 3 lines of context, hunks sorted by file then line. The file's own line endings (LF or CRLF) are kept. A diff only changes lines inside the located block, except `s3-public-access-block`, which appends a new block after the bucket block. The header comment says `Proposed fix for review. Do not apply to a live account without review.`
- Snippet format: the corrected attribute or block in HCL, labelled `apply this to <address> in your Terraform`.
- The patch is a file the user downloads (`.diff`; snippets as `.txt`). Nothing writes to the user's files or to any cloud account.

## Required properties (fast-check)
Adds to `graph-model.md`. Graph-model property 4 ("applying a remediation never increases total risk") is realised in this spec by reachability, not by path scores (property 13).
12. Applying the full `minimalFixSet` (every step has a generator) leaves no crown jewel reachable from `internet`, checked by BFS on the re-scanned graph.
13. Applying any single proposed fix that has no `opens-path` flag and no `adds-edge` warning never grows the reachable node set, the reachable crown jewel set, the exposed sensitivity or the min cut cost (clouds without required access). For every generator except the two `iam-scope-*` ones, the flag and the warning are never set.
14. A no-op patch reports zero change.
15. Validation is deterministic.
16. Patching never mutates its input; the order in which the proposals of a fix set are applied does not change the patched model; a second `proposeFixes` on the patched model gives no proposal for a step already closed.
