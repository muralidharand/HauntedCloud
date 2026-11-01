---
inclusion: always
---

# Safety rules (non-negotiable)

- Read-only. Never write code that creates, modifies or deletes resources in a real cloud account. Fixes are output as patches/PRs for human review only.
- Live AWS mode (stretch) uses a read-only role (AWS managed `SecurityAudit` / `ViewOnlyAccess`). Never request write permissions.
- No real secrets anywhere in the repo. Fixture keys must be obviously fake (e.g. `AKIAEXAMPLEHAUNTED01`) and listed in the secret-scan allowlist.
- Haunted-house Terraform in `fixtures/` is intentionally vulnerable. Add a header comment: "INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY". Never run `terraform apply` on fixtures.
- Uploaded user files are processed in memory and not stored unless the user opts in.
- The tool analyzes infrastructure configuration only. Do not add features that scan or attack third-party websites, networks or applications.
- LLM output is never executed and never decides findings.
