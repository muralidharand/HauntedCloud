# Requirements Document

## Introduction
The `remediation-loop` feature closes the Detect, Trace, Defend, Validate loop. For a selected choke point, the minimal fix set, or a single finding, the engine proposes a Terraform fix, the user reviews and approves it, and the engine re-scans the patched model and proves the result with before and after numbers. The analyst view gets the screens for it.

Scope:
1. Fix generators in `packages/engine/src/remediation/fixes/`, one per fix rule (see `remediation.md`), as pure functions that produce patch ops on `RawResource` attributes.
2. A side map recorded by the linker from each graph edge to the Terraform attribute that creates it (edge sources).
3. Two output modes: a unified diff against the user's `.tf` file (found with a small brace-matching block locator), or an HCL snippet when only `plan.json` is available. Both always produce the patched in-memory model.
4. Validation by reachability: apply the ops to `RawResource` attributes, re-run `mapAndLink` and `scan`, compare which crown jewels and nodes the internet reaches, which edges changed, the min cut cost and the required access. Fixes that open a route or break required access are flagged and need an explicit override.
5. "Fix all" for the whole `minimalFixSet`, with residual steps (risk that stays) reported with mitigations.
6. Analyst view: a Fix tab in the inspector with the choke point and fix set actions, a diff or snippet viewer, parameter inputs (suggestions prefilled), Approve, a before and after card, ghosted removed edges on the current graph, and a `.diff` download.
7. Property tests, fixture tests for the three haunted houses, and one Playwright test.

Non-goals: applying anything to a cloud or to the user's files (output is a patch for human review), deleting resources, CloudFormation and CDK fix output, fixes that need a full HCL parser (modules, `for_each` expansion, variables), live AWS mode, Bedrock narration of fixes, the monitoring and decoy mitigations themselves (they are only listed as planned), choosing between equally cheap alternative fixes for the user, the maze game.

Constraints: `.kiro/steering/remediation.md` (shared values), `.kiro/steering/security-rules.md` ("Fix rules", FC-1 to FC-15, required access), `.kiro/steering/safety.md` (never touch a live cloud, never delete a resource, uploads stay in memory), `.kiro/steering/graph-model.md` (property 4, choke points, minimal fix set, required access), `.kiro/steering/risk-scoring.md` (risk score, display only here), `.kiro/steering/structure.md` (`remediation/fixes/*.ts`, `apply.ts`, `validate.ts`; apps import the engine only through `@hauntedcloud/engine`; no Halloween names in engine or analyst code), `.kiro/steering/tech.md` (same code in Node and browser, no `fs` in `packages/engine/src`, a 500-resource plan scans in under 3 seconds) and the earlier specs (`blast-radius`: `minimalFixSet`, `stepFixCost`, `FIX_RULES`; `iac-parsers`: `mapAndLink`, `RawResource`; `analyst-view`).

## Glossary
- **Fix Generator, Fix Proposal, Patch Ops, Patched Model, Output Mode, Validation, Edge Source, Residual Step**: as defined in `remediation.md`.
- **Selection**: what the user chose to fix: a `choke` step (one entry of `chokePoints.edges`), the `fixSet` (every step of `minimalFixSet`), or a `finding` (a node id and a finding id from the supported list in `remediation.md`).
- **Target**: the `RawResource` address a generator edits.
- **Source Files**: the `.tf` texts available in memory, each with its name.
- **Required Access**: `ScanInput.requiredAccess` (`graph-model.md`).
- **Newly Reachable**: a node reachable from `internet` after the fix and not before.

## Requirements

### Requirement 1: Fix generators
**User Story:** As a cloud engineer, I want each fix to be the smallest Terraform change that breaks the path, so that I can review it quickly and trust it.

#### Acceptance Criteria
1. THE engine SHALL contain one module per generator of the table in `remediation.md` in `packages/engine/src/remediation/fixes/<id>.ts`, each exporting a pure function and a descriptor (`id`, the FC rules it answers, the resource types it edits, its parameter declarations). A generator SHALL NOT read the network, the clock or random numbers, SHALL NOT mutate its input, SHALL NOT produce text edits (the renderers do), and SHALL return the same output for the same input, array order included.
2. THE set SHALL include at least: restrict a security group CIDR (`sg-restrict-cidr`); scope an IAM action or resource wildcard to the specific target (`iam-scope-wildcard`); scope `iam:PassRole` on `*` to named roles (`iam-scope-passrole`); add `aws_s3_bucket_public_access_block` (`s3-public-access-block`); set a Lambda function URL `authorization_type` to `AWS_IAM` (`lambda-url-auth-iam`); set an API Gateway method `authorization` to `AWS_IAM` (`apigw-method-auth-iam`); pin an OIDC trust `sub` to one repository and branch (`oidc-pin-sub`); require IMDSv2 (`imdsv2-required`).
3. A generator SHALL change only what is needed: the world-open entry of the one ingress rule that creates the edge (other rules and entries of the group stay); the one statement (and only the one entry) of a policy that creates the edge; the one `sub` value of the trust policy. Everything else in the resource SHALL be unchanged.
4. A generator SHALL NEVER delete a resource, remove or flip (`Effect`) a policy statement, or widen any permission. THE op set SHALL make the first two impossible by construction (no delete op; `json-set` refuses a `Statement` entry or `Effect` as its target; `json-remove-item` only removes one exact `Action` entry and never empties the list; `json-add-statement` only appends an `Allow` statement with no lone `*`, copying the original `Condition`). WHEN the only way to close an edge would need one of these, THE rule SHALL be guidance and the step residual.
5. EVERY FC rule in `fix-cost.ts` SHALL be either answered by at least one generator or listed as `guidance` in `remediation.md` with its reason. A test SHALL compare `FIX_RULES` with the generator descriptors and the guidance list and fail when a rule is in neither, or in both. `imdsv2-required` answers no rule and SHALL be marked hardening.
6. THE descriptor tables in code and the table in `remediation.md` SHALL agree; a test SHALL parse the table (ids, FC rules, resource types) and compare, as the `fix-cost` sync test does.
7. A generator SHALL declare each value it cannot derive as a parameter with `name`, `label`, `description`, `placeholder`, `kind` and `required`, and MAY give a `suggestion` that the engine derives from the plan (Requirement 2.5). THE proposal SHALL be built with the placeholder text for every missing value.
8. **PassRole split.** `iam-scope-passrole` SHALL NOT narrow the permissions of the statement's other actions. WHEN the statement holds `iam:PassRole` together with other actions, THE fix SHALL remove `iam:PassRole` from that statement and append a new statement with only `iam:PassRole` on the named roles (copying the `Condition`); every other action keeps exactly its resources and conditions. WHEN the statement holds only `iam:PassRole`, its `Resource` SHALL be replaced in place. WHEN `iam:PassRole` is matched only through a wildcard action pattern, THE step SHALL be residual with reason `not-splittable`. WHEN the text layer cannot make the split safely inside `jsonencode` or a heredoc, THE proposal SHALL be a snippet (reason `not-editable`) while the patched model is still produced. A test SHALL check that a statement with `iam:PassRole` and `lambda:CreateFunction` on `*` keeps `lambda:CreateFunction` on `*` after the fix, in the patched model (the ops), in the diff text and in the re-scanned graph (the edge that depends on `lambda:CreateFunction` is still derived).
9. Every generator SHALL be covered by a unit test with: the target it handles, one near-miss it must not handle (wrong type, already fixed, evidence statement does not match, value unknown), the exact patch ops, and idempotence (the generator proposes nothing on the patched model for the same edge).

### Requirement 2: Parameters
**User Story:** As a user, I want the tool to propose the values it can work out, to ask for the ones it cannot, and to refuse bad values.

#### Acceptance Criteria
1. PARAMETER kinds and validators SHALL be exactly those in `remediation.md`, defined once in `remediation/parameters.ts`. A value SHALL be validated before it is used in ops, diffs or snippets.
2. A value that fails validation SHALL give an error naming the parameter and the rule that failed, and the proposal SHALL stay `needs-parameters`. A world-open CIDR, a wildcard where the kind forbids one, and any value containing `"`, `\`, a backtick, a newline, `${` or `%{` SHALL be rejected.
3. WHILE a proposal is `needs-parameters`, THE engine SHALL still return the snippet with placeholders (never a diff), SHALL NOT run validation, and SHALL NOT allow approval.
4. WHEN all required parameters have a valid value (typed or suggested), THE proposal SHALL be `ready` and can be validated (Requirement 6).
5. SUGGESTIONS SHALL be derived only from the plan: the non-admin roles for `iam-scope-passrole`; for `iam-scope-wildcard`, a resource of the same service that is neither a crown jewel nor the edge target. THE value SHALL be the resolved ARN from the plan (synthesized when the plan does not carry it) and the suggestion SHALL carry the Terraform reference (`hclRef`) when the plan declares the resource, so a diff written from it is correct in any account. A suggestion SHALL be prefilled only when exactly one candidate exists; otherwise the parameter has no value and the proposal is `needs-parameters` in snippet mode with reason `no-value`.
6. A prefilled value SHALL be marked `suggested: true` with the note "confirm this value" in the plan, the validation result and the downloaded patch header; it SHALL NOT be applied before the user approves.
7. Parameter values SHALL NOT be stored or logged by the engine. Nothing about them leaves the page.

### Requirement 3: Edge sources (linker side map)
**User Story:** As a maintainer, I want every graph edge traced back to the Terraform attribute that created it, so that a fix edits the right place and fails closed when it cannot tell.

#### Acceptance Criteria
1. `mapAndLink` SHALL return `edgeSources` and `findingSources` as in `remediation.md`, recorded by the linker where it creates each relationship, inbound exposure and listed finding. THE graph schema (`NormalizedResource`, `Node`, `Edge`) SHALL NOT change; the maps are separate results.
2. `PolicyStatement` SHALL get an optional `origin: { attribute, index }` set by the policy parser; the existing IAM unit tests and the parser snapshots SHALL otherwise be unchanged. THE design SHALL list the snapshot impact (expected: none for the graph, added field in statement dumps).
3. EVERY edge of the three haunted houses created from a policy statement, a security group rule, a function URL, an API Gateway method, a bucket exposure, a trust policy or an instance profile SHALL have at least one source. A test SHALL check this by scanning each house and listing edges without a source (the expected list is exactly the guidance-only kinds).
4. Several statements or rules that create one edge SHALL give several sources, sorted by address, attribute path, statement index.
5. THE map SHALL be a pure function of the resources (deterministic, independent of input order) and SHALL cost no measurable time on the 500-resource scan (inside the 3 second budget; measured).
6. A graph edge SHALL be resolved to sources through its node ids (the address is the id without its `<type>:` prefix). An edge with no source SHALL give a residual step with reason `no-source`, never a guessed edit.

### Requirement 4: Selections, proposals and residual steps
**User Story:** As an analyst, I want to start from a choke point, from the whole fix set, or from one finding, and get the right fix or an honest statement of what is left.

#### Acceptance Criteria
1. THE engine SHALL export `proposeFixes(context, selection, values?)` returning `{ proposals, residual }`. A `choke` selection takes one entry of `chokePoints.edges` (keyed by `from>to>kind`); a `fixSet` selection takes every step of `minimalFixSet`; a `finding` selection takes a node id and a finding id.
2. FOR a step, THE function SHALL propose fixes for every edge kind of the step (a step is closed only when every parallel edge is closed), using the FC rule from `estimateFixCost` and the edge sources to choose the generator and the Target. A generator SHALL fail closed: if it cannot prove that it handles this edge (for example the statement at the source index does not carry the evidence action), it SHALL NOT patch and the step SHALL be residual with reason `not-editable`.
3. A step whose edges are answered only by guidance rules (or whose edit is `not-editable`, `no-source` or `not-splittable`) SHALL appear in `residual` with the reason, the rule id, `fix`, `reason`, and mitigations as defined in `remediation.md` (hardening, monitoring, decoy; the last two with `available: false`). A step with a mix SHALL propose the generated fixes and list the rest in `residual`. THE word "unfixable" SHALL NOT appear in engine code, UI text or docs.
4. EACH proposal SHALL have: `id` (stable hash of generator, Target, attribute path, statement index and condition detail, so two edges of a step that need the same edit give one proposal; independent of parameter values), `generator`, `target` (address), `rule` (FC id or `hardening`), `closes` (step keys it is meant to close), `summary` (one plain-text sentence), `ops`, `parameters` (declarations plus current values and `suggested` flags), `status` (`needs-parameters` | `ready`), `mode` (`diff` | `snippet`) with `modeReason` when `snippet`, and `text` (the diff hunk or the snippet).
5. `values` SHALL be keyed by proposal id and parameter name; calling the function again with new values SHALL be cheap (no scan) so the UI can re-render on every keystroke.
6. THE output SHALL be deterministic and independent of the order of `rawResources` (the full set permuted).
7. THE engine SHALL throw an error naming the id for a selection that does not exist in the scan (an unknown `choke` key, a finding the node does not carry), like other analysis inputs. A finding outside the supported list SHALL give a residual entry with its hardening text, not an error.

### Requirement 5: Output modes
**User Story:** As a user, I want a diff against my real file when possible, and a clear snippet when not.

#### Acceptance Criteria
1. THE block locator (`remediation/hcl-block.ts`) SHALL find top-level `resource "<type>" "<name>" {` in a `.tf` text and return its range. It SHALL count braces while skipping double-quoted strings (including `${ ... }` interpolation, which may contain braces and strings), `#`, `//` and `/* */` comments, and heredoc bodies. It SHALL NOT parse HCL beyond that and SHALL NOT modify text outside the block it edits.
2. THE locator SHALL also provide the editors the generators need: a top-level `key = value` attribute inside a block; a nested block (`metadata_options { ... }`); a list entry inside an attribute value; and a statement object inside `jsonencode({ ... })` (and a JSON heredoc), found by brace matching and addressed by its index in the `Statement` list.
3. EVERY editor SHALL check before it edits: the statement at the index holds the action or condition key the edge source names; the attribute holds the expected old value. A failed check SHALL give `not-editable` and snippet mode, never an edit.
4. IN diff mode THE engine SHALL produce a unified diff per file in the format of `remediation.md` (3 lines of context, `a/` and `b/` prefixes, hunks in file and line order, line endings of the file kept). The diff SHALL apply cleanly to the original text, and the text it produces SHALL contain exactly the values the ops set. A test SHALL include a small unified-diff applier (test code only) and check this for every built-in house fix.
5. THE engine SHALL use diff mode only when the target block is found in exactly one Source File and every edit passes its check. OTHERWISE it SHALL use snippet mode with the reason code (`not-found`, `ambiguous`, `module`, `indexed`, `not-editable`, `no-value`). Addresses with a module prefix or an index (`[0]`, `["key"]`) SHALL use snippet mode.
6. IN snippet mode THE engine SHALL produce the corrected HCL attribute, statement or block, labelled `apply this to <address> in your Terraform`. The snippet SHALL show the whole replaced attribute or statement, not a diff.
7. A diff or snippet SHALL contain no value that is not from the original source, the generator, a plan-derived suggestion, or a validated parameter. User file content that appears in a diff is plain text (the UI renders it as text only).
8. BOTH modes SHALL produce the same patched model (Requirement 6.1); the mode only decides how the edit is described.
9. Text edit failures SHALL never throw to the caller: they fall back to snippet mode with `not-editable`.
10. **Demo fix gate.** THE Asylum primary demo fix SHALL be produced in diff mode, and a test SHALL fail if it falls back to snippet. THE primary demo fix is the top `chokePoints.edges` entry of the Asylum answer key (`iam:PassRole` on `*`, `aws_iam_role_policy.fn_escalate`, a `jsonencode` policy). IF the `jsonencode` statement edit cannot be made reliable (it passes the editor unit tests, the generated-block property tests of Requirement 9, and the Asylum diff test), THEN the demo fix SHALL be the Lambda URL change (`aws_lambda_function_url.api`, `authorization_type = "AWS_IAM"`), the e2e test SHALL use it, and the policy statement edit SHALL fall back to snippet mode with `not-editable` for every policy not proven. The decision SHALL be recorded in the tasks log and reported to the user, not made silently.

### Requirement 6: Validation (re-scan and prove)
**User Story:** As a user, I want proof that the fix closes the route and does not open another or break anything.

#### Acceptance Criteria
1. THE engine SHALL export `applyOps(rawResources, ops)` returning a new `RawResource[]` (inputs never mutated), and `validateFixes(context, plan)` that: applies the ops of all proposals to the `RawResource` attributes, runs `mapAndLink`, builds the scan input from the same pins, required access and options as the original scan, runs `scan`, and compares with the scan before. THE graph SHALL NOT be edited directly at any point.
2. THE comparison SHALL be by reachability and SHALL NOT enumerate paths. THE result SHALL have the shape in `remediation.md`: `reachability` (`jewelsBefore`, `jewelsAfter`, `jewelsClosed`, `newlyReachable`, counts), `edges` (`removed`, `added`), `minCut` (before, after, `removesRequiredAccess` after), `exposedSensitivity` (before, after), `blastRadius` of `internet` (before, after: `nodeCount`, `crownJewelCount`, `totalSensitivity`), `listedPaths` (display only), `topRisk` (display only), `requiredAccess`, `status`, `flags`, `warnings`, `planDigest`, `canApprove`.
3. `opens-path` (a blocking flag) SHALL be set exactly when `newlyReachable` is not empty. `adds-edge` is a WARNING, not a flag: it SHALL be listed in `warnings` exactly when an edge key is in the scan after and not before, SHALL be shown in the before and after card with the edges, and SHALL NEVER block approval or appear in an override. Only `opens-path`, `breaks-required-access`, `unresolved-parameters` and `invalid-patch` block. Listed-path differences SHALL NEVER set a flag or warning: a path that appears in the listed top-k after the fix only is reported as "newly listed".
4. THE required access check SHALL list every `requiredAccess` triple that is present in the graph before and missing after, and set `breaks-required-access` for it. WHEN a triple was missing before the fix, it SHALL NOT be reported as broken by the fix.
5. `canApprove` SHALL be true only when there are no flags. A flagged result SHALL be approvable only through an explicit override: `approveFixes(plan, validation, { override: true })`. Without it the function SHALL return a refusal naming the flags, not throw. An overridden approval SHALL be recorded as `overridden: true` with the overridden flags and SHALL be written in the `.diff` header comment. `unresolved-parameters` and `invalid-patch` SHALL NOT be overridable.
5a. **Approval needs a current validation of the exact final patch.** Validation SHALL run only on request (browsing or editing a selection SHALL NOT scan). EVERY plan SHALL have a `digest` over its sorted ops, parameter values, modes and rendered patch text; a validation SHALL carry the `planDigest` it ran on. `approveFixes` SHALL refuse with `reason: 'stale-validation'` (override or not) unless `validation.planDigest === plan.digest`. Any parameter change, source file change or change of selection therefore invalidates the check. FOR a fix set, the validation of the combined plan SHALL be the one that counts; per-proposal validations SHALL never approve anything. `validationIsCurrent(plan, validation)` SHALL be exported so the UI does not compare digests itself. A unit test SHALL cover: approve after validate succeeds; approve after a parameter edit and before re-validation is refused as stale; approve after re-validation succeeds; approve of a fix set after one proposal's value changed is refused.
6. A proposal with no ops (a no-op patch) SHALL give no removed or added edge, nothing newly reachable, all deltas 0 and status `ok`.
7. Validation SHALL be deterministic (deep-equal results for the same input, including after permuting `rawResources`) and SHALL NOT mutate its inputs.
8. A parser or scan error on the patched model SHALL be returned as the flag `invalid-patch` with the message, `canApprove` false, never thrown.
9. THE cost of one validation on a 500-resource plan SHALL stay inside the 3 second budget (one `mapAndLink` and one `scan`, best of 3, as the attack-paths performance test); no path cap is needed because paths are not enumerated for the comparison.

### Requirement 7: Fix all (minimal fix set)
**User Story:** As a user facing several fixes, I want one action that applies the cheapest set, proves what it closes, and tells me what remains.

#### Acceptance Criteria
1. WITH a `fixSet` selection THE engine SHALL propose fixes for every step of `minimalFixSet`, merge them into one patched model and validate the result once for the set; each proposal SHALL be validatable alone on request (`perProposal`), without running a scan per proposal by default.
2. TWO proposals with the same op on the same attribute SHALL be applied once; two proposals with different ops on the same attribute SHALL be reported as a conflict naming both proposals and the attribute, and SHALL block validation and approval until resolved. Edits SHALL NEVER be applied twice. THE result SHALL NOT depend on the order of the proposals.
3. WHEN any step is residual, THE result SHALL say so, list those steps with their mitigations, SHALL report `jewelsAfter` from the re-scan, and SHALL NOT claim that no route remains.
4. WHEN every step has a generator and all parameters are valid, THE re-scanned graph SHALL have no crown jewel reachable from `internet` (BFS on the full graph). Required access SHALL still hold, except when `minimalFixSet.removesRequiredAccess` was true: then `breaks-required-access` SHALL be set before approval.
5. THE combined diff SHALL list files and hunks in a fixed order (file name, then line) so the `.diff` download is deterministic.

### Requirement 8: Public API and safety
**User Story:** As an app developer, I want a small API, and as a security engineer I want proof that nothing is applied.

#### Acceptance Criteria
1. `packages/engine/src/index.ts` SHALL export `buildRemediationContext`, `proposeFixes`, `applyOps`, `validateFixes`, `approveFixes`, `validationIsCurrent`, `renderPatch`, `FIX_GENERATORS` (descriptors), `locateResourceBlock`, and their types and zod schemas. `apps/*` SHALL import them only through `@hauntedcloud/engine`.
2. THE code SHALL run in Node and in the browser: no `fs`, no `child_process`, nothing from `apps/*`. A test SHALL scan `packages/engine/src/remediation` for Node-only imports.
3. THE engine SHALL NOT write files or call the network. "Approve" SHALL mean "the user accepted this patch": it unlocks the download and the marks on the graph. It SHALL NOT change any file, resource or account.
4. NO generated op SHALL delete a resource, remove or flip a policy statement, or widen a permission; a test SHALL run every generator over every fixture and check the ops against the op rules, and a second test SHALL check by re-scan that `edges.added` is empty and `newlyReachable` is empty for every single fix of every house (with the test table values).
5. UPLOADED `.tf` and plan content SHALL stay in memory (`safety.md`). The upload size limit (`MAX_FILE_BYTES`) SHALL apply to `.tf` files too.
6. Fixtures stay intentionally vulnerable; the patch header SHALL say `Proposed fix for review. Do not apply to a live account without review.` Diffs against built-in house files SHALL NOT be written back to `fixtures/`.

### Requirement 9: Property-based tests
**User Story:** As a maintainer, I want properties that hold for any cloud.

#### Acceptance Criteria
1. WITH fast-check (at least 100 runs, printed seed), THE suite SHALL check on generated clouds of `RawResource` of the supported types (a new `arbRawCloud` in the style of `test/properties/analysis-generators.ts`: internet exposure through security groups, function URLs, API methods and buckets; roles with generated policy statements; OIDC trusts; instances; data stores and secrets; no `requiredAccess`):
   - **Property 12:** WHEN every step of `minimalFixSet` has a generator and parameters are filled (suggestions or generated valid values), applying the whole set leaves no crown jewel reachable from `internet`, checked by BFS on the re-scanned graph (not on listed paths);
   - **Property 13:** applying any single proposed fix without the `opens-path` flag or the `adds-edge` warning never grows the reachable node set, the reachable jewel set, the exposed sensitivity or the min cut cost; and for every generator except `iam-scope-wildcard` and `iam-scope-passrole` neither is ever set. The PassRole split SHALL also satisfy: every action other than `iam:PassRole` of every statement keeps its resources and conditions (checked on generated statements by comparing the patched policy with the original); A counterexample SHALL fail the test, never be filtered out;
   - **Property 14:** a patch with no ops reports zero change;
   - **Property 15:** proposals and validation are deep-equal for repeated runs and for permuted `rawResources`;
   - **Property 16:** inputs are never mutated; applying the proposals of a fix set in any order gives the same patched model; a second `proposeFixes` on the patched model gives no proposal for a closed step;
   - the diff of every generated fix applies cleanly (test applier) and yields text that contains the values of the ops;
   - the block locator returns the same block when comment lines, strings with braces, `${ }` interpolation, heredocs and CRLF line endings are inserted into the block (generated block bodies); and the statement editor edits the same statement index under the same insertions.
2. THE generators of test data SHALL include: wildcards in several statement positions, string or list `Action` and `Resource`, CRLF files, blocks with nested blocks, resources with the same type and different names, already-fixed values, and statements with a `Condition`.
3. EACH property test SHALL name the numbered property it covers in `remediation.md` or `graph-model.md`.

### Requirement 10: Fixture tests (haunted houses)
**User Story:** As a maintainer, I want the three houses to prove the loop end to end.

#### Acceptance Criteria
1. FOR each directory in `fixtures/haunted-houses/*/`, THE test SHALL load `plan.json` and `main.tf`, take the house's `requiredAccess` from `expected.json`, fill each parameter from its `suggestion` or from a value in a test table (one row per house and proposal, with a comment saying where the value comes from), run a `fixSet` selection, and check the properties below. Houses SHALL be discovered by listing the directory.
2. **Manor and Asylum** SHALL reach zero reachable crown jewels after "fix all", with generated fixes only (no residual step), `requiredAccess.intact` true, empty `newlyReachable` and empty `edges.added`, and every diff applying cleanly.
3. **Possessed Lab** SHALL have exactly the residual list the test states: the step `entry:aws_lb.web>compute:aws_ecs_service.legacy>network` with rule FC-9 and its mitigations, and no other. `jewelsAfter` SHALL equal the crown jewels still reachable when only the other two steps of the fix set are cut (computed in the test with `hopDistances`), `requiredAccess` SHALL stay intact, and the test SHALL NOT claim zero reachable jewels. IF the generators or the key are the thing to change, THEN the test SHALL fail with a readable message and the change SHALL be proposed to the user; the key is never edited silently and no generator is shaped to match a key.
4. THE test SHALL also check, per house, each `chokePoints` entry that has a generator: the validation SHALL close the same crown jewels that the key's `closesPaths` ends in, or report the difference in a readable message naming the house and edge.
5. THE test SHALL check that no fix removes a `requiredAccess` triple of any house (the Possessed Lab declares two).
6. THE `main.tf` of each house SHALL stay unchanged by the tests (no writes).

### Requirement 11: Analyst view
**User Story:** As an analyst, I want to fix a choke point from the graph, review the change, approve it, and see the proof.

#### Acceptance Criteria
1. THE inspector SHALL have a "Fix" tab (state `tab: 'fix'`) next to Details, Attack paths and Blast radius. THE detail panel of a choke point edge SHALL have a "Fix this" button that selects the tab with a `choke` selection. THE Fix tab SHALL have a "Fix all (minimal fix set)" button that starts a `fixSet` selection with nothing selected on the graph. When the edge has only guidance, THE tab SHALL say so and show the residual step with its mitigations instead of a Fix button. "Fix all" lives in the Fix tab; there is no second session.
2. THE Fix tab SHALL show, for the selection: (a) the proposal summaries and the FC rule; (b) the diff viewer (mode `diff`) or the snippet viewer with the label "apply this to <address> in your Terraform" (mode `snippet`), with the reason when the mode is `snippet`; (c) one input per parameter with its label, description and placeholder, prefilled with the suggestion (visibly marked "suggested, confirm this value", editable) and the validation error beside it; (d) the residual steps with mitigations as text (monitoring and decoy marked "planned"); (e) Approve.
3. THE Fix tab SHALL NOT scan while the user browses or edits. It SHALL have a "Check fix" button that runs `validateFixes` on the exact final plan (the combined set for fix-all) and shows the result as a preview (flags, warnings, jewels closed). APPROVE SHALL be enabled only when `validationIsCurrent(plan, validation)` and the validation has no flags. ANY parameter edit SHALL mark the result "out of date, check again", disable Approve, and keep it disabled until the check is run again. A flagged current validation SHALL show the flags in plain text and a separate, explicit "Approve anyway" with a warning (not the default focus), except for flags that cannot be overridden; "Approve anyway" SHALL also require a current validation. Warnings (`adds-edge`) SHALL be shown in the preview and the card and SHALL NOT disable Approve.
4. AFTER Approve THE tab SHALL show a before and after card: crown jewels reachable (count and names), exposed sensitivity, blast radius of the internet (nodes, crown jewels), min cut cost, listed paths (count) with the removed ones struck through and the word "removed", "newly listed" paths as text, `newlyReachable` nodes (if overridden), the `adds-edge` warning with the added edges (text, never blocking), and the required access result. Every number SHALL come from the engine result.
5. THE graph SHALL show the result as marks on the current session: each edge of `edges.removed` is ghosted (low opacity and dashed) and carries the label text "removed" in its detail panel. The marks appear after Approve and are cleared by "Reset" or by loading another house or plan. Colour is never the only carrier. Any new colour or opacity SHALL be a token added to `game-design.md` first (consumed through `tokens.ts` and the contrast test); no component SHALL hard-code a colour.
6. THE UI SHALL provide "Download patch": all diffs of the selection in one `remediation-<label>.diff` file; when any proposal is in snippet mode, the snippets in one `remediation-<label>.txt` file, one per address. THE file SHALL be built in the browser from `renderPatch`; nothing is uploaded.
7. THE UI SHALL compute no security logic: no traversal, no diff or snippet text built from graph data, no reachability or risk arithmetic. A static test SHALL fail when analyst code contains such code (extending the wording and traversal tests).
8. THE session (`ScanSession`) SHALL keep what the engine needs for fixes (the raw resources, `edgeSources`, `findingSources`, the `.tf` Source Files) in memory only, built through an additive result of `terraformPlanSource.load`. THE built-in houses SHALL bundle `main.tf` as they bundle `plan.json`. THE UI SHALL let the user attach `.tf` files next to an uploaded `plan.json`; without them every fix is in snippet mode.
9. ALL plan, file and parameter derived strings SHALL be rendered as text only; a name or a file line like `<img onerror=...>` SHALL not execute.
10. THE Fix tab SHALL be keyboard-operable (tab order, labelled inputs and buttons, errors announced), and meet the contrast rules of the tokens test. The "Lights on" and reduced motion behaviours SHALL be unchanged.

### Requirement 12: Playwright test
**User Story:** As a judge, I want proof that one review and one click turn a haunted door into a closed path.

#### Acceptance Criteria
1. A Playwright test SHALL load the Asylum, select the primary demo fix (Requirement 5.10) on the choke point list, and check: the diff viewer shows the `main.tf` change (the file name and the `+` and `-` lines of the engine's own `proposeFixes` result, computed in the test; for the PassRole fix, the removed `iam:PassRole` and the added statement are visible), the suggested parameter value is prefilled and marked, Approve is DISABLED before "Check fix" is clicked, "Check fix" shows the preview with no flags, Approve becomes enabled, and after Approve the before and after card shows the engine's numbers with listed paths 2 before and 0 after, crown jewels reachable 2 before and 0 after, and "removed" next to both paths.
2. THE test SHALL check that the removed edges are ghosted on the graph through the `__hcTest` hook (the count equals the engine's `edges.removed`) and that "Reset" clears them.
3. THE test SHALL click "Download patch" and check that the downloaded file equals the engine's rendered patch.
4. THE test SHALL edit the parameter value (to a different valid value) and check that Approve becomes disabled with the text "out of date, check again" and stays disabled until "Check fix" is clicked again. THE test SHALL also run a flagged fix: on the Manor, naming the assets bucket without its objects (`arn:aws:s3:::manor-app-assets-example`, no `/*`) takes away the web role's required read, so the check shows `breaks-required-access`, Approve is disabled, "Approve anyway" is a separate control that is not focused and disappears when the value changes (the check is stale), and after a new check it records the override. (Changed during implementation: the first idea, passing PassRole to the admin role, is not flagged by the engine: the route stays open and no new node becomes reachable. The page says "This fix closes no route to a crown jewel" in that case, informational only, and the card shows the jewels still reachable.)
5. THE test SHALL use the existing e2e build and `window.__hcTest` pattern; the dev server SHALL stay under `scripts/e2e-server.mjs`.

### Requirement 13: Documentation and steering
**User Story:** As a contributor or judge, I want the rules written down.

#### Acceptance Criteria
1. `.kiro/steering/remediation.md` SHALL be the single place for shared values (generators, parameters, edge sources, validation, flags, override, residual steps, fix all, diff and snippet rules, properties 12 to 16). It exists and was updated before the design; later changes go there first.
2. `.kiro/steering/security-rules.md` "Fix rules" SHALL point to it (done).
3. `.kiro/steering/game-design.md` SHALL get the tokens for the removed-edge ghost (opacity and dash) before UI code.
4. `docs/REMEDIATION.md` (one page): the four steps, the generators, the two modes, an Asylum example with numbers from a real run, flagged and override, residual steps, and the limits (no modules, no `for_each`, no variables).
5. NO Halloween name SHALL appear in engine code, analyst code, or this feature's tests; "garlic ward" and similar stay in the UI theme.

## Decisions recorded from review
1. Validation does not enumerate paths. It compares reachability (jewels reachable, nodes newly reachable, edges removed and added, min cut cost, exposed sensitivity) and shows the scan's top-k paths for display only. This removes the path cap and keeps validation to one re-scan.
2. `opens-path` means "a node is newly reachable from `internet`". `adds-edge` (an edge exists after and not before) is kept as a WARNING shown in the before and after card; it never blocks approval. Only `opens-path`, `breaks-required-access`, `unresolved-parameters` and `invalid-patch` block, and only the first two can be overridden.
3. "Total risk" in graph-model property 4 is realised by reachability and exposed sensitivity (monotone and exact). Path scores are display only, because a hidden path surfacing after a fix can legitimately raise a listed score.
4. `unfixable` is now "residual" with mitigations (hardening, monitoring, decoy). Monitoring and decoy are listed as planned and link to the future detection-coverage and honeytoken specs; nothing acts on them.
5. Fixture expectations: Manor and Asylum reach zero reachable crown jewels with generated fixes only; Possessed Lab expects exactly the `lb -> ecs` residual step. No generator or key is bent to change this.
6. The Asylum primary demo fix must be produced in diff mode; the Lambda URL change is the named fallback if the `jsonencode` statement edit is not reliable, decided by a gate and reported.
7. Suggested parameter values are prefilled, marked and editable; nothing is applied before Approve. When no suggestion exists, the proposal is a snippet with a placeholder and cannot be approved.
8. "Fix all" lives in the Fix tab of the inspector. Results are marks on the current graph plus a before and after card; there is no second session.
9. Edge sources are a side map recorded by the linker; the graph schema does not change.
10. Approved earlier: guidance rules FC-1, 2, 4, 9, 14, 15; IAM fixes always ask for or confirm their value; locator limits fall back to snippets; approval changes no file or account; the snippet-mode download is a text file.

## Points for the design to settle (not blocking requirements)
- The textPlan vocabulary and the editors' exact behaviour for each generator, and how `hclRef` is written inside `jsonencode` and in a JSON heredoc.
- How the snapshot of parsers changes with `PolicyStatement.origin` (and whether `origin` is stripped from serialized dumps).
- How `buildRemediationContext` gets the raw resources and edge sources out of `terraformPlanSource.load` without changing its existing result type.
- The `__hcTest` additions for ghosted edges.
11. `iam-scope-passrole` splits the statement: `iam:PassRole` is removed from the original and a new statement with only `iam:PassRole` on the named roles is appended; other actions keep their resources. If the text layer cannot make the split safely it is a snippet and the demo gate uses the Lambda URL fix; a `iam:*`-style wildcard match is residual (`not-splittable`).
12. Validation runs on request. Approve needs a current validation of the exact final patch (plan digest equals the validation's digest); any parameter edit invalidates it. The demo is therefore: Fix, review the diff, Check fix, Approve.
