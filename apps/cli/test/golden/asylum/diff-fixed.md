<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This change closes 2 attack paths.

| | Severity | Risk | Path | Detection |
|---|---|---|---|---|
| Closed | critical | 82 | internet → entry:aws_lambda_function_url.api → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password → data:aws_db_instance.customers | first seen at step 5 of 6 |
| Closed | critical | 80 | internet → entry:aws_lambda_function_url.api → compute:aws_lambda_function.api → identity:aws_iam_role.fn → identity:aws_iam_role.admin → secret:aws_secretsmanager_secret.db_password | first seen at step 5 of 5 |

<sub>haunted 0.0.0-golden</sub>
