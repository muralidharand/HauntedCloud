# Review report after task 9

Diff: base fixtures/haunted-houses/asylum/plan.json, head demo/asylum-extra-door/plan.json.

## (a) PR comment (real action dist, dry run, no network)

Command: HAUNTEDCLOUD_DRY_RUN=1 INPUT_BASE_PLAN=... INPUT_HEAD_PLAN=... INPUT_FAIL_ON=new-path node apps/action/dist/index.js
Outputs: new-paths=2, closed-paths=0, new-entry-points=1, critical=2, failed=true (exit 1, as intended for fail-on new-path).

---
<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This PR opens 1 new haunted door and 2 new ghost trails.

| | Severity | Risk | Path | Detection |
|---|---|---|---|---|
| New | critical | 82 | internet → entry:aws_lambda_function_url.live → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password → data:aws_db_instance.customers | first seen at step 5 of 6 |
| New | critical | 80 | internet → entry:aws_lambda_function_url.live → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password | first seen at step 5 of 5 |

```mermaid
flowchart LR
  n0["internet"]
  n1["entry:aws_lambda_function_url.live"]
  n2["compute:aws_lambda_function.api"]
  n3["identity:aws_iam_role.fn"]
  n4["identity:aws_iam_role.admin"]
  n5["secret:aws_secretsmanager_secret.db_password"]
  n6["data:aws_db_instance.customers"]
  n0 -->|"invoke"| n1
  n1 -->|"invoke"| n2
  n2 -->|"runs-as"| n3
  n3 -->|"pass-role"| n4
  n4 -->|"read"| n5
  n5 -->|"credential"| n6
  classDef door fill:#fde2e2,stroke:#c0392b
  classDef jewel fill:#fff3cd,stroke:#b7791f
  class n0 door
  class n5,n6 jewel
```

### Suggested fixes

<details><summary>Fix for the new paths (snippets)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.
# In aws_iam_role_policy.fn_escalate (statement 0), limit iam:PassRole to arn:aws:iam::123456789012:role/asylum-fn-role instead of *.

# apply this to aws_iam_role_policy.fn_escalate in your Terraform
# In aws_iam_role_policy.fn_escalate (statement 0), limit iam:PassRole to arn:aws:iam::123456789012:role/asylum-fn-role instead of *.
# replace statement 0 of policy with:
{
  Action   = "iam:PassRole"
  Effect   = "Allow"
  Resource = "arn:aws:iam::123456789012:role/asylum-fn-role"
}
````

</details>

<sub>haunted 0.1.0</sub>

---

## (b) SARIF summary (haunted diff --base ... --head ... --sarif)

- Rule: HC-PATH-001 (one rule), tool name "haunted".
- Results: 2.
  1. level error, critical, risk 82, 6 steps (internet to data:aws_db_instance.customers). locations: none. relatedLocations: 0.
  2. level error, critical, risk 80, 5 steps (internet to secret:aws_secretsmanager_secret.db_password). locations: none. relatedLocations: 0.
- Hidden-count notification: none (no --min-risk given, nothing hidden).
- Both results have partialFingerprints (hauntedcloud/v1) and properties riskScore, severity, steps.

Observation: neither result has a location, even with --tf demo/asylum-extra-door. The plan.json has no file/line evidence, so "first step with a known file/line" finds none. GitHub code scanning accepts results without locations in some cases but may not show them inline.
