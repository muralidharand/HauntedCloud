## Attack path scan

possessed-lab/plan.json: 3 entry points, 6 attack paths.

| Severity | Risk | Path | Detection |
|---|---|---|---|
| critical | 89 | internet → entry:aws_lb.web → compute:aws_ecs_service.legacy → identity:aws_iam_role.task → data:aws_dynamodb_table.orders | visibility unknown |
| critical | 89 | internet → entry:aws_lb.web → compute:aws_ecs_service.legacy → identity:aws_iam_role.task → secret:aws_secretsmanager_secret.partner_keys | first seen at step 4 of 4 |
| critical | 85 | internet → identity:aws_iam_role.ci_deploy → data:aws_s3_bucket.tf_state | visibility unknown |
| critical | 83 | internet → identity:aws_iam_role.ci_deploy → identity:aws_iam_role.deploy → data:aws_s3_bucket.customer_data | visibility unknown |
| critical | 83 | internet → identity:aws_iam_role.ci_deploy → identity:aws_iam_role.deploy → secret:aws_secretsmanager_secret.partner_keys | first seen at step 3 of 3 |

1 more not shown (use --top).

```mermaid
flowchart LR
  n0["internet"]
  n1["entry:aws_lb.web"]
  n2["compute:aws_ecs_service.legacy"]
  n3["identity:aws_iam_role.task"]
  n4["data:aws_dynamodb_table.orders"]
  n5["secret:aws_secretsmanager_secret.partner_keys"]
  n6["identity:aws_iam_role.ci_deploy"]
  n7["data:aws_s3_bucket.tf_state"]
  n8["identity:aws_iam_role.deploy"]
  n9["data:aws_s3_bucket.customer_data"]
  n0 -->|"network"| n1
  n1 -->|"network"| n2
  n2 -->|"runs-as"| n3
  n3 -->|"read"| n4
  n3 -->|"read"| n5
  n0 -->|"assume"| n6
  n6 -->|"read"| n7
  n6 -->|"assume"| n8
  n8 -->|"read"| n9
  n8 -->|"read"| n5
  classDef door fill:#fde2e2,stroke:#c0392b
  classDef jewel fill:#fff3cd,stroke:#b7791f
  class n0 door
  class n4,n5,n7,n9 jewel
```

### Suggested fixes

<details><summary>Minimal fix set (cost 4)</summary>

Needs a value: Resources the identity keeps (aws_iam_role_policy.task)

Needs a value: Resources the identity keeps (aws_iam_role_policy.task)

Needs a value: Repository (aws_iam_role.ci_deploy)

Needs a value: Branch (aws_iam_role.ci_deploy)

````diff
# Proposed fix for review. Do not apply to a live account without review.
# In aws_iam_role_policy.agent_tools (statement 0), replace arn:aws:s3:::possessed-lab-customer-data-example, arn:aws:s3:::possessed-lab-customer-data-example/* with arn:aws:s3:::lab-support-kb-example, arn:aws:s3:::lab-support-kb-example/* for s3:GetObject, s3:ListBucket (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# In aws_iam_role_policy.task (statement 0), replace arn:aws:dynamodb:us-east-1:123456789012:table/lab-orders with <RESOURCE_ARN> for dynamodb:GetItem, dynamodb:Query, dynamodb:Scan (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# In aws_iam_role_policy.task (statement 1), replace arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-* with <RESOURCE_ARN> for secretsmanager:GetSecretValue (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# In the trust policy of aws_iam_role.ci_deploy (statement 0), replace repo:* for token.actions.githubusercontent.com:sub with repo:<REPO_OWNER>/<REPO_NAME>:ref:refs/heads/<BRANCH>.

# apply this to aws_iam_role_policy.agent_tools in your Terraform
# In aws_iam_role_policy.agent_tools (statement 0), replace arn:aws:s3:::possessed-lab-customer-data-example, arn:aws:s3:::possessed-lab-customer-data-example/* with arn:aws:s3:::lab-support-kb-example, arn:aws:s3:::lab-support-kb-example/* for s3:GetObject, s3:ListBucket (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# replace statement 0 of policy with:
{
  Action   = [
    "s3:GetObject",
    "s3:ListBucket"
  ]
  Effect   = "Allow"
  Resource = [
    "arn:aws:s3:::lab-support-kb-example",
    "arn:aws:s3:::lab-support-kb-example/*"
  ]
}

# apply this to aws_iam_role_policy.task in your Terraform
# In aws_iam_role_policy.task (statement 0), replace arn:aws:dynamodb:us-east-1:123456789012:table/lab-orders with <RESOURCE_ARN> for dynamodb:GetItem, dynamodb:Query, dynamodb:Scan (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# replace statement 0 of policy with:
{
  Action   = [
    "dynamodb:GetItem",
    "dynamodb:Query",
    "dynamodb:Scan"
  ]
  Effect   = "Allow"
  Resource = "<RESOURCE_ARN>"
}

# apply this to aws_iam_role_policy.task in your Terraform
# In aws_iam_role_policy.task (statement 1), replace arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-* with <RESOURCE_ARN> for secretsmanager:GetSecretValue (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# replace statement 1 of policy with:
{
  Action   = "secretsmanager:GetSecretValue"
  Effect   = "Allow"
  Resource = "<RESOURCE_ARN>"
}

# apply this to aws_iam_role.ci_deploy in your Terraform
# In the trust policy of aws_iam_role.ci_deploy (statement 0), replace repo:* for token.actions.githubusercontent.com:sub with repo:<REPO_OWNER>/<REPO_NAME>:ref:refs/heads/<BRANCH>.
# replace statement 0 of assume_role_policy with:
{
  Action    = "sts:AssumeRoleWithWebIdentity"
  Condition = {
    StringEquals = {
      token.actions.githubusercontent.com:aud = "sts.amazonaws.com"
    }
    StringLike   = {
      token.actions.githubusercontent.com:sub = "repo:<REPO_OWNER>/<REPO_NAME>:ref:refs/heads/<BRANCH>"
    }
  }
  Effect    = "Allow"
  Principal = {
    Federated = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
}
````

</details>

<sub>haunted 0.0.0-golden</sub>
