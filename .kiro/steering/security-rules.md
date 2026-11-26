---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/rules/**", "packages/engine/src/analysis/**", "packages/engine/src/remediation/**", "packages/engine/test/rules/**"]
---

# How to write security rules and fixes

> **Status (2026-11-26).** What is built from this file: the fix cost rubric (FC-1 to FC-15, `analysis/fix-cost.ts`), the network exposure findings (`parsers/aws/exposure.ts`), the fix rules (as generators, see `remediation.md`) and the detection coverage section. Not built: rule files with `HC-*` ids, MITRE and CIS fields per rule, the severity scale as a per-rule field, the toxic-combination analysis, and the escalation pattern detector below. Of the patterns, the engine models only the PassRole and admin-equivalent cases (`pass-role` and `assume` edges, the `iam:admin-equivalent` finding). MITRE technique ids are kept per edge kind in `graph/techniques.ts`.


## Principles
- Accuracy over volume. A false "critical" destroys trust. When IAM evaluation is uncertain (conditions, NotAction, resource wildcards we cannot resolve), mark the edge with lower confidence instead of guessing.
- Every finding must carry evidence: file, line, and the exact policy statement or attribute that caused it.
- Every finding maps to MITRE ATT&CK (cloud matrix) where one applies, and to a CIS AWS Foundations control where one applies.

## Severity scale
| Severity | Meaning |
| --- | --- |
| critical | On an attack path to a crown jewel from the internet |
| high | Gives admin-equivalent access, or exposes a crown jewel directly |
| medium | Widens blast radius but not on a current path |
| low | Hygiene; no reachable impact today |
Severity of a rule may be raised by the toxic-combination analysis; never lowered.

## IAM privilege escalation patterns to detect (minimum set)
- `iam:PassRole` + (`lambda:CreateFunction` or `lambda:UpdateFunctionConfiguration`) + `lambda:InvokeFunction`
- `iam:PassRole` + `ec2:RunInstances`
- `iam:CreatePolicyVersion` / `iam:SetDefaultPolicyVersion`
- `iam:AttachUserPolicy` / `iam:AttachRolePolicy` / `iam:PutUserPolicy` / `iam:PutRolePolicy`
- `iam:CreateAccessKey` on another user
- `iam:UpdateAssumeRolePolicy`
- `sts:AssumeRole` chains to a more privileged role
- Any `Action: "*"` or `iam:*` with `Resource: "*"`

Action names above were checked against the AWS Service Authorization Reference (iam, lambda, ec2, sts pages) on 2026-11-12; all exist with these spellings. Notes for rule authors:
- `iam:PassRole` is a permission-only action (not an API call). Its resource type is `role`; the useful condition key is `iam:PassedToService`. `ec2:RunInstances` also requires `iam:PassRole` (to `ec2.amazonaws.com`) when an instance profile is attached.
- `iam:AttachRolePolicy`, `iam:AttachUserPolicy`, `iam:PutRolePolicy`, `iam:PutUserPolicy`, `iam:CreatePolicyVersion`, `iam:SetDefaultPolicyVersion` and `iam:UpdateAssumeRolePolicy` are all "Permissions management" access level. `iam:CreateAccessKey` is "Write" with resource type `user`.
- `sts:AssumeRole` is "Write" with resource type `role`; trust policy conditions (for example `sts:ExternalId`) apply.
- Verified to exist but not yet in the minimum set (candidates): `iam:AttachGroupPolicy`, `iam:PutGroupPolicy`.
- Always match action names case-insensitively and by pattern (`iam:Attach*`, `*`), via `allows()` from the `iac-parsers` spec. Never by list membership.

## Network exposure findings
A world-open security group rule (`0.0.0.0/0` or `::/0`) creates an `internet` edge for any port. The mapper also attaches these findings to the exposed node (values in `risk-scoring.md`, code in `parsers/aws/facts.ts`):
- `net:admin-port-open:<port>` for ports 22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200 inside the rule's range.
- `net:all-ports-open` for protocol `-1` or a 0 to 65535 range. That rule gets only this finding (it implies the admin ports). Explicit ranges that cover some admin ports (for example 20-3400) still get `net:admin-port-open:<port>` for those ports.
They raise a path's exploitability only; they never change edge existence or weight, so closing them (restricting the CIDR) is a fix that removes the `network` edge, and lowering them alone is hardening. Rules about admin ports open to the internet read these findings instead of re-parsing the security group.

## Fix rules
- A fix is a minimal Terraform patch (unified diff) on the user's own files. Smallest change that breaks the path.
- Prefer, in order: restrict network source → remove the over-broad action → add a condition → add a guardrail resource (e.g. `aws_s3_bucket_public_access_block`).
- Before proposing, re-run the scan on the patched model and report: paths closed, new paths opened, blast radius change, risk change.
- Never propose deleting a resource.
- Respect the "required access" list in the scan input; a fix that removes required access is rejected.
- Generators, parameters, the validation result, flags and the override rule are in `remediation.md`.

## Fix cost (shared scale)
Used to rank choke points and to break ties when several edges close the same paths (choke point tie-break in `graph-model.md`). Used by the blast-radius, remediation-loop and haunted-houses specs. Integer 1 to 5 per edge, for the cheapest Terraform change that removes that edge:
| fixCost | Meaning | Example |
| --- | --- | --- |
| 1 | Narrows a permission or setting; intended behaviour unchanged | Scope `iam:PassRole` to one non-admin role; restrict an OIDC `sub` to one repository |
| 2 | Small config change that might affect behaviour | Raise a minimum version or setting that clients must meet |
| 3 | Changes intended exposure or behaviour | Make a public endpoint authenticated; make a load balancer internal |
| 4 | Removes or replaces an identity or attachment | Replace the role a function runs as |
| 5 | Redesign | Split a service, move data stores |
Ties on `fixCost` are broken by `from>to>kind` in code-unit order, so rankings are deterministic. Upgrading a vulnerable image lowers exploitability (risk) but does not remove a `network` edge, so it is not a path-closing fix.

### Fix cost rubric (how the engine estimates `fixCost`)
Code: one ordered rule list in `packages/engine/src/analysis/fix-cost.ts` (`estimateFixCost`); nothing else assigns a cost. Each rule describes the FIX that removes the edge and the reason for its level on the scale above. The FIRST matching rule wins. A rule is never added to match one answer key: if a recorded cost disagrees with the rule a fix belongs to, the key is the thing to review. The result carries the id of the rule used, so a reader sees why.

A path step (all parallel edges between one node pair) costs the MAX of the costs of its edges, because closing the step means closing every edge of it.

| Rule | Matches (edge) | Fix | Cost | Reason |
| --- | --- | --- | --- | --- |
| FC-1 | `runs-as` | Replace or detach the role (instance profile, task role, function role) | 4 | Replaces an attachment; the workload needs another identity |
| FC-2 | `credential` | Remove the stored credential and use role-based authentication | 4 | Replaces how a service authenticates; callers change |
| FC-3 | `assume` from `internet` | Pin the trust policy `sub` (or equivalent claim) to one repository or principal | 1 | Narrows who may assume; legitimate callers keep working |
| FC-4 | `assume` from any other node | Change the role-to-role trust policy or remove the caller's `sts:AssumeRole` | 3 | Changes which identities may use the role; callers must be re-checked |
| FC-5 | `read`, `write`, `escalate` or `invoke` from an admin-equivalent identity | Restrict the admin-equivalent role | 3 | Every use of the role must be re-checked; behaviour may change |
| FC-6 | `pass-role` | Scope `iam:PassRole` to one non-admin role (Resource or `iam:PassedToService`) | 1 | Narrows a permission; intended behaviour unchanged |
| FC-7 | `read`, `write` or `escalate` from any other identity | Narrow the wildcard or scope the policy to the resource the identity needs | 1 | Narrows a permission; intended behaviour unchanged |
| FC-8 | `invoke` from an identity or `ai` node | Scope the invoke permission to the intended target | 1 | Narrows a permission; intended behaviour unchanged |
| FC-9 | any kind from an `entry` node to a `compute` or `ai` node | Detach the backend from the entry (or take the entry down) | 3 | Changes the intended exposure of the service |
| FC-10 | `network` from `internet`, when the target has `net:admin-port-open:*` or `net:all-ports-open` and NOT `net:service-port-open` | Restrict the source CIDR | 1 | No legitimate public service uses those rules; behaviour unchanged |
| FC-11 | `network` from `internet`, when the target has `net:service-port-open` | Make the service internal or restrict who may call it | 3 | A public service stops being public; intended exposure changes |
| FC-12 | `read` from `internet` (public bucket or snapshot) | Enable the public access block, or stop sharing | 2 | Small change, but breaks a bucket that is meant to serve public content |
| FC-13 | `invoke` or `prompt` from `internet` | Put authentication in front of the endpoint or chatbot | 3 | Makes a public endpoint authenticated; clients must change |
| FC-14 | `network` not from `internet` | Restrict the security group source to the caller's group | 1 | Narrows a setting; intended behaviour unchanged |
| FC-15 (default) | anything else | Unknown fix shape | 3 | Assume it changes intended behaviour; reported with the rule id so it can be reviewed |

An `internet -> X` `network` edge whose target has none of the three port findings (for example a publicly accessible RDS instance) matches no port rule and falls to FC-15.

Admin-equivalent identity: an identity whose policies allow `Action: "*"` or `iam:*` on `Resource: "*"` with a certain verdict from `allows()` (the same pattern as the last item of the escalation list above; a conditional verdict does not count). The linker records it as the node finding `iam:admin-equivalent` (`FACTS.IAM_ADMIN_EQUIVALENT` in `parsers/aws/facts.ts`). The statement set of an identity includes its inline policies, the customer managed policies attached to it (`aws_iam_policy` through `aws_iam_role_policy_attachment` or `aws_iam_user_policy_attachment`) and the AWS managed policies attached by ARN that are in the bundled table (`parsers/iam/aws-managed.ts`, for example `AdministratorAccess`, which is `*` on `*`). The probe is the action string `iam:*` on `*`: the patterns `*` and `iam:*` match it, `iam:Put*` does not, and a `NotAction` that excludes `iam:*` (PowerUserAccess) does not grant it. An AWS managed policy that is not in the table, or a policy that cannot be resolved, is never "no permissions": the linker warns and adds `unknown:managed-policy` to the identity, and the identity is not marked admin-equivalent on a guess.

## Detection coverage (signature feature)
For each edge kind, define which log source would record it, e.g. `read` on S3 needs CloudTrail S3 data events; `assume` is logged by CloudTrail management events; `network` needs VPC flow logs. Set `edge.logged` accordingly from the logging nodes found.
