<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This change opens 1 new entry point and 2 new attack paths.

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

<details><summary>Fix this PR's change (snippets)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.

# apply this to aws_lambda_function_url.live in your Terraform
# Set authorization_type = "AWS_IAM" on aws_lambda_function_url.live (callers must sign their requests).
authorization_type = "AWS_IAM"
````

</details>

<details><summary>Existing risk on this route (snippets)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.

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

<sub>haunted 0.0.0-golden</sub>
