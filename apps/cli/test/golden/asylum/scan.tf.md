## Attack path scan

asylum/plan.json: 1 entry points, 2 attack paths.

| Severity | Risk | Path | Detection |
|---|---|---|---|
| critical | 82 | internet → entry:aws_lambda_function_url.api → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password → data:aws_db_instance.customers | first seen at step 5 of 6 |
| critical | 80 | internet → entry:aws_lambda_function_url.api → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password | first seen at step 5 of 5 |

```mermaid
flowchart LR
  n0["internet"]
  n1["entry:aws_lambda_function_url.api"]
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

<details><summary>Minimal fix set (cost 1)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.
# In aws_iam_role_policy.fn_escalate (statement 0), limit iam:PassRole to arn:aws:iam::123456789012:role/asylum-fn-role instead of *.
--- a/asylum/main.tf
+++ b/asylum/main.tf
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

<sub>haunted 0.0.0-golden</sub>
