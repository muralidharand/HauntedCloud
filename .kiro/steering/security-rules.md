---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/rules/**", "packages/engine/src/analysis/**", "packages/engine/src/remediation/**", "packages/engine/test/rules/**"]
---

# How to write security rules and fixes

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

## Fix rules
- A fix is a minimal Terraform patch (unified diff) on the user's own files. Smallest change that breaks the path.
- Prefer, in order: restrict network source → remove the over-broad action → add a condition → add a guardrail resource (e.g. `aws_s3_bucket_public_access_block`).
- Before proposing, re-run the scan on the patched model and report: paths closed, new paths opened, blast radius change, risk change.
- Never propose deleting a resource.
- Respect the "required access" list in the scan input; a fix that removes required access is rejected.

## Detection coverage (signature feature)
For each edge kind, define which log source would record it, e.g. `read` on S3 needs CloudTrail S3 data events; `assume` is logged by CloudTrail management events; `network` needs VPC flow logs. Set `edge.logged` accordingly from the logging nodes found.
