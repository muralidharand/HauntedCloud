<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This change closes 6 attack paths and 1 entry point.

| | Severity | Risk | Path | Detection |
|---|---|---|---|---|
| Closed | critical | 89 | internet → entry:aws_lb.web → compute:aws_ecs_service.legacy → identity:aws_iam_role.task → data:aws_dynamodb_table.orders | visibility unknown |
| Closed | critical | 89 | internet → entry:aws_lb.web → compute:aws_ecs_service.legacy → identity:aws_iam_role.task → secret:aws_secretsmanager_secret.partner_keys | first seen at step 4 of 4 |
| Closed | critical | 85 | internet → identity:aws_iam_role.ci_deploy → data:aws_s3_bucket.tf_state | visibility unknown |
| Closed | critical | 83 | internet → identity:aws_iam_role.ci_deploy → identity:aws_iam_role.deploy → data:aws_s3_bucket.customer_data | visibility unknown |
| Closed | critical | 83 | internet → identity:aws_iam_role.ci_deploy → identity:aws_iam_role.deploy → secret:aws_secretsmanager_secret.partner_keys | first seen at step 3 of 3 |
| Closed | critical | 80 | internet → entry:aws_api_gateway_rest_api.chat → ai:aws_bedrockagent_agent.support → identity:aws_iam_role.agent_tools → data:aws_s3_bucket.customer_data | visibility unknown |

<sub>haunted 0.0.0-golden</sub>
