# Review report after task 9 (v2, after the user's decisions)

Diff: base fixtures/haunted-houses/asylum/plan.json, head demo/asylum-extra-door/plan.json, tf-dir demo/asylum-extra-door.
Changes applied: SARIF falls back to the resource block line (action skips unlocated results and says why); duplicate fix comment removed; "Fix this PR's change" before "Existing risk on this route" (minimal fix set alone when no new-step fix closes all new paths); Terraform addresses instead of node ids; "New crown jewels at risk" line (omitted here: the demo exposes no jewel that was not already reachable).
Checks: npm test (all workspaces) passed; secret-scan passed; action dist rebuilt and its dist test passed. npm run lint fails only in packages/engine/scripts/test-rules.mjs (no-undef URL/console/process), which this work did not touch.

## (a) PR comment (real action dist, dry run, no network; exit 1 from fail-on new-path as intended)

---
<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This PR opens 1 new haunted door and 2 new ghost trails.

| | Severity | Risk | Path | Detection |
|---|---|---|---|---|
| New | critical | 82 | internet → aws_lambda_function_url.live → aws_lambda_function.api → aws_iam_role.fn → aws_iam_role.admin → aws_secretsmanager_secret.db_password → aws_db_instance.customers | first seen at step 5 of 6 |
| New | critical | 80 | internet → aws_lambda_function_url.live → aws_lambda_function.api → aws_iam_role.fn → aws_iam_role.admin → aws_secretsmanager_secret.db_password | first seen at step 5 of 5 |

```mermaid
flowchart LR
  n0["internet"]
  n1["aws_lambda_function_url.live"]
  n2["aws_lambda_function.api"]
  n3["aws_iam_role.fn"]
  n4["aws_iam_role.admin"]
  n5["aws_secretsmanager_secret.db_password"]
  n6["aws_db_instance.customers"]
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

<details><summary>Fix this PR's change (diff)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.
# Set authorization_type = "AWS_IAM" on aws_lambda_function_url.live (callers must sign their requests).
--- a/demo/asylum-extra-door/main.tf
+++ b/demo/asylum-extra-door/main.tf
@@ -156,5 +156,5 @@
 resource "aws_lambda_function_url" "live" {
   function_name      = aws_lambda_function.api.function_name
   qualifier          = "live"
-  authorization_type = "NONE"
+  authorization_type = "AWS_IAM"
 }
````

</details>

<details><summary>Existing risk on this route (diff)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.
# In aws_iam_role_policy.fn_escalate (statement 0), limit iam:PassRole to arn:aws:iam::123456789012:role/asylum-fn-role instead of *.
--- a/demo/asylum-extra-door/main.tf
+++ b/demo/asylum-extra-door/main.tf
@@ -52,7 +52,7 @@
       {
         Effect   = "Allow"
         Action   = "iam:PassRole"
-        Resource = "*"
+        Resource = "arn:aws:iam::123456789012:role/asylum-fn-role"
       },
       {
         Effect   = "Allow"
````

</details>

<sub>haunted 0.1.0</sub>
---

## (b) SARIF summary

CLI: haunted diff --base ... --head ... --tf demo/asylum-extra-door --sarif (the action's sarif-output file is identical).
- Rule HC-PATH-001, 2 results, both level error (critical).
- Result 1 (risk 82): locations[0] demo/asylum-extra-door/main.tf:156 (aws_lambda_function_url.live), relatedLocations 5 (lines 66, 32, 83, 109, 123).
- Result 2 (risk 80): locations[0] main.tf:156, relatedLocations 4 (lines 66, 32, 83, 109).
- Messages use addresses, e.g. "critical: internet → aws_lambda_function_url.live → aws_lambda_function.api → ... (risk 82)".
- Hidden-count notification: none (no --min-risk).
- Without --tf: 2 results with no locations; stderr says "note: 2 of 2 SARIF results have no location (no file or line is known; give --tf to locate them)." In the action, no file would be written and the job summary would say why.
