## Attack path scan

manor/plan.json: 1 entry points, 1 attack paths.

| Severity | Risk | Path | Detection |
|---|---|---|---|
| critical | 90 | internet → compute:aws_instance.web → identity:aws_iam_role.web → data:aws_s3_bucket.customers | visibility unknown |

```mermaid
flowchart LR
  n0["internet"]
  n1["compute:aws_instance.web"]
  n2["identity:aws_iam_role.web"]
  n3["data:aws_s3_bucket.customers"]
  n0 -->|"network"| n1
  n1 -->|"runs-as"| n2
  n2 -->|"read"| n3
  classDef door fill:#fde2e2,stroke:#c0392b
  classDef jewel fill:#fff3cd,stroke:#b7791f
  class n0 door
  class n3 jewel
```

### Suggested fixes

<details><summary>Minimal fix set (cost 1)</summary>

````diff
# Proposed fix for review. Do not apply to a live account without review.
# In aws_iam_role_policy.web_s3 (statement 0), replace * with arn:aws:s3:::manor-app-assets-example, arn:aws:s3:::manor-app-assets-example/* for s3:* (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).

# apply this to aws_iam_role_policy.web_s3 in your Terraform
# In aws_iam_role_policy.web_s3 (statement 0), replace * with arn:aws:s3:::manor-app-assets-example, arn:aws:s3:::manor-app-assets-example/* for s3:* (FC-7: Narrow the wildcard or scope the policy to the resource the identity needs).
# replace statement 0 of policy with:
{
  Action   = "s3:*"
  Effect   = "Allow"
  Resource = [
    "arn:aws:s3:::manor-app-assets-example",
    "arn:aws:s3:::manor-app-assets-example/*"
  ]
}
````

</details>

<sub>haunted 0.0.0-golden</sub>
