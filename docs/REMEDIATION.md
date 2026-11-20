# Remediation loop

Detect, trace, defend, validate. The engine finds a route to a crown jewel, proposes the smallest Terraform change that cuts it, and re-scans the patched model to prove the result. Nothing is applied: the output is a patch (or a snippet) for a person to review. The shared values are in `.kiro/steering/remediation.md`; this page is the short version.

## The four steps

1. **Pick** what to fix: one choke point edge ("Fix this" in the edge details), the whole minimal fix set ("Fix all" in the Fix tab), or a step on a listed attack path.
2. **Review** the proposal: a unified diff against your `main.tf`, or a labelled snippet when only `plan.json` is available. Values the engine cannot know (an office range, a repository) are inputs with a placeholder. A value the engine can work out from the plan (the one other bucket the app should keep) is prefilled, marked "confirm this value", and editable. Nothing is applied before you approve.
3. **Check** the exact patch. The engine applies it to the `RawResource` attributes (never to the graph), maps and scans again, and compares reachability: which crown jewels the internet reaches, which nodes became reachable, which edges were removed or added, the cost of the cheapest cut, and the required access.
4. **Approve**. Approve needs a check of the current patch. Any edit makes the earlier check "out of date, check again". Approve unlocks the before and after card, the marks on the graph and the download.

## Generators

| Generator | Rule | Change |
| --- | --- | --- |
| `iam-scope-wildcard` | FC-5, FC-7, FC-8 | Replace the `Resource` entries of the one statement that reaches the target with the resources the identity keeps |
| `iam-scope-passrole` | FC-6 | Limit `iam:PassRole` to named roles; other actions of the statement keep their resources (the statement is split when it holds several actions) |
| `oidc-pin-sub` | FC-3 | Pin the OIDC `sub` condition to one repository and branch |
| `sg-restrict-cidr` | FC-10, FC-11 | Replace the world-open source of one ingress rule with a range you name |
| `s3-public-access-block` | FC-12 | Add a public access block (or turn on its four flags) |
| `lambda-url-auth-iam` | FC-13 | `authorization_type = "AWS_IAM"` |
| `apigw-method-auth-iam` | FC-13 | `authorization = "AWS_IAM"` |
| `imdsv2-required` | hardening | `http_tokens = "required"`; offered as a mitigation, closes no path |

FC-1, 2, 4, 9, 14 and 15 are guidance only: the engine states the fix and the reason and does not write a patch. A fix never deletes a resource, removes or flips a policy statement, or widens a permission (the op set has no such operation).

## Two modes

- **Diff mode** needs the `.tf` text (the built-in houses bundle `main.tf`). The engine locates `resource "<type>" "<name>"` with a small brace-matching scanner (strings, comments, `${}` and heredocs are skipped; it is not an HCL parser), checks that the statement or block it is about to edit says what the plan says, and edits only that. Anything it cannot edit safely falls back to a snippet with a reason (`not-found`, `ambiguous`, `module`, `indexed`, `not-editable`, `no-value`).
- **Snippet mode** shows the corrected attribute or statement, labelled `apply this to <address> in your Terraform`.

Both modes produce the same patched in-memory model, so the check is never weaker in snippet mode. Policy documents in diffs use literal ARNs, never references: a reference inside `jsonencode` makes the policy unknown at plan time and hides it from the scanner on the next plan.

## Flags, warnings and override

| | Meaning | Blocks Approve | Can be overridden |
| --- | --- | --- | --- |
| `opens-path` | A node is reachable from the internet after the fix and was not before | yes | yes |
| `breaks-required-access` | An edge in `requiredAccess` is gone | yes | yes |
| `unresolved-parameters` | A value is still needed | yes | no |
| `invalid-patch` | The patched model does not map or scan | yes | no |
| `adds-edge` (warning) | The fix adds an edge between nodes | no | not applicable |

"Approve anyway" is a separate control, needs a current check, and is written into the `.diff` header. A fix that closes nothing (for example passing PassRole to the admin role) is not flagged: the page says "This fix closes no route to a crown jewel".

## Residual steps

A step no generator can close stays a risk. It is listed with its rule, the reason, and mitigations: hardening (the rule's text, a vulnerability finding on the target, IMDSv2 as a diff for an instance), monitoring and decoy (both marked "planned": nothing acts on them). Fix all never claims "no route remains" while a residual step exists.

## Example: the Asylum

The top choke point is `iam:PassRole` on `*` in `aws_iam_role_policy.fn_escalate` (rule FC-6, cost 1). The plan prefills the one non-admin role, `aws_iam_role.fn`. The diff changes two lines:

```
-        Resource = "*"
+        Resource = "arn:aws:iam::123456789012:role/asylum-fn-role"
```

After "Check fix" (numbers from a real run; the page shows the same):

| | Before | After |
| --- | --- | --- |
| Crown jewels reachable | 2 | 0 |
| Attack paths listed | 2 | 0 |
| Exposed sensitivity | 1.8 | 0 |
| Reached from the internet (nodes) | 6 | 3 |
| Cost of the cheapest cut | 1 | 0 |

Fix all on the three houses (same run): Manor 1 jewel to 0, Asylum 2 to 0, Possessed Lab 4 to 2 with one residual step, the load balancer to ECS service step (FC-9, cost 3), which only guidance covers. The Lab's required access (the ECS task role's reads, the support agent's read of its knowledge base) stays intact.

## Limits

No modules (`module.` addresses are snippets), no `count` or `for_each`, no variables or `data.aws_iam_policy_document` policies (snippets), no HTTP API routes or launch templates (not parsed), no IAM statement written in a heredoc. A policy statement that grants `iam:PassRole` through a wildcard action (`iam:*`) cannot be split and is a residual step. A check is one re-map and one re-scan of the plan, run in the browser; it has no timing test on a 500-resource plan yet.

## Decoys
For a residual step the framework also offers a decoy (category decoy, never part of a fix set or Fix all). See [LANTERN_TRAPS.md](LANTERN_TRAPS.md).
