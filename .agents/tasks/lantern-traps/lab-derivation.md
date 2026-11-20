# Possessed Lab: decoy suggestion derived by hand (lantern-traps task 2)

Derived from `fixtures/haunted-houses/possessed-lab/main.tf`, the existing key (`attackPaths`, `logged`) and the verified table in `.kiro/steering/detection-coverage.md`. No engine code or output was used.

## 1. The residual step
Fix-all on the lab leaves the step `entry:aws_lb.web|compute:aws_ecs_service.legacy` (kind `network`, cost 3, FC-9: guidance, no generator). It is in `minimalFixSet` and closes P2 and P3.

## 2. The top path containing the step
P2 and P3 both contain the step. Both have `totalWeight` 5 and no conditional edge, so their rank weights tie. The tie breaks by `nodes.join('>')` in code-unit order: the two strings are equal up to `identity:aws_iam_role.task>`, then `data:aws_dynamodb_table.orders` (P2) against `secret:aws_secretsmanager_secret.partner_keys` (P3). `d` < `s`, so P2 ranks first. Top path = P2.

## 3. The holder
P2 nodes by index: 0 `internet`, 1 `entry:aws_lb.web`, 2 `compute:aws_ecs_service.legacy`, 3 `identity:aws_iam_role.task`, 4 `data:aws_dynamodb_table.orders`. The step's `from` is index 1. The earliest identity node at index >= 1 is index 3, `identity:aws_iam_role.task` (the ECS task role, `task_role_arn` of `aws_ecs_task_definition.legacy`). Index 1 is an `entry` and index 2 a `compute` node, so no identity exists earlier on the route. The attacker holds the role only after the `runs-as` step (step 3).

## 4. Paths through the holder
Of P1 to P6, only P2 and P3 contain `identity:aws_iam_role.task` (P1, P4, P5 run through `ci_deploy` and `deploy`; P6 through `agent_tools`). Both are listed.

## 5. The decoy route
`nodes[0..3]` + the decoy: `internet`, `entry:aws_lb.web`, `compute:aws_ecs_service.legacy`, `identity:aws_iam_role.task`, `secret:aws_secretsmanager_secret.decoy_secret_task`. Four steps. Decoy node id = `secret:` + `aws_secretsmanager_secret.decoy_<kind>_<holder label>` = `decoy_secret_task` (the holder address is `aws_iam_role.task`, label `task`).

## 6. `loggedRoute`
Steps 1 to 3 are the same steps as in P2 and P3, so they keep the key's values: step 1 `internet` to `entry:aws_lb.web` `false` (no `aws_flow_log` in the plan, so `vpc-flow` is absent: the row is verified for `false`), step 2 `network` into the ECS service `false` (same reason), step 3 `runs-as` from ECS `null` (no verified page). Adding the decoy adds a secret, a policy on the task role and alert route resources (logging nodes with no edges), so none of these three values changes.

Step 4, `read` from the task role to the decoy secret. The row is "`read` / `write` Secrets Manager secret": `cloudtrail-mgmt`, all Secrets Manager calls are management events, `GetSecretValue` is a read-only management event. The lab has one trail, `aws_cloudtrail.main`:
- `enable_logging` is not set, default `true`.
- no `event_selector` and no `advanced_event_selector`, so the default applies: management events, read and write (`read_write_type` `All`).
- not an organization trail (`is_organization_trail` unset, default `false`).
- `is_multi_region_trail = false`, so it is a single-region trail. Its home Region is its own `region` (not set), else the provider Region: `us-east-1` (`provider "aws"`). The decoy secret is regional; the generator writes it in the same provider, so its Region is `us-east-1`. Both Regions are stated and equal, so the single-region trail covers it. No selector narrows the read.
Result `true` through `cloudtrail-mgmt`, the same row and the same trail that make step 4 of P3 (the partner-keys read) `true` in the key. `loggedRoute` = `[false, false, null, true]`.

The suggestion never edits the trail (the secret decoy never edits an existing trail); the trail already records the touch, so the proposal is not rejected as `unlogged-trap`.

## 7. Metrics
`firstLoggedStep` = first `true` index of the path's `logged`. `firstAlertedStep` = first alerted step: the lab has no `aws_guardduty_detector` (stated in the main.tf header and the existing note), so no `may-alert` step exists, and without a decoy nothing alerts.

| Path | before `firstLoggedStep` | before `firstAlertedStep` | route first `true` | after `firstLoggedStep` | after `firstAlertedStep` |
| --- | --- | --- | --- | --- | --- |
| P2 `[false, false, null, false]` | null (no `true`) | null | 4 | min non-null = 4 | 4 |
| P3 `[false, false, null, true]` | 4 | null | 4 | min(4, 4) = 4 | 4 |

The decoy's alarm is generated with the suggestion (rule `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`, topic, topic policy, target) and the touch step is `true`, so the alarm is wired at the touch step: `firstAlertedStep` after = the last route index = 4 for both paths.

P2: the decoy gives a first sighting that did not exist (null to 4) and the first alarm (null to 4). P3: the partner-keys read at step 4 was already recorded, so the first sighting stays at 4; the decoy adds the alarm (null to 4) but no earlier sighting, because no identity exists before step 3.

## 8. Name and status
Secrets in the plan: only `lab/prod/partner-keys`. Common slash-prefix of the plan's secret names (a single secret gives its directory): `lab/prod/`. Name = `lab/prod/db-admin-backup`. It neither equals nor prefixes `lab/prod/partner-keys`, nor does `lab/prod/db-admin-backup-` prefix it: no collision.
Account id: the plan's ARN literals give the single id `123456789012`. Region: provider constant `us-east-1`. Provider pin `= 6.73.0` is not older than 5.27.0. The holder's policy (`lab-task-data`) allows `GetSecretValue` only on `lab/prod/partner-keys-*`, which does not match `lab/prod/db-admin-backup-*`, so the holder policy is added. Trail present and recording the touch: no minimal trail and no log bucket parameter. Status `ready` (with the `no-subscriber` warning, which never blocks).

## 9. Differences from the design
None. Every value equals the design expectation: holder, route, `loggedRoute`, P2 (null to 4, null to 4), P3 (4 to 4, null to 4), name `lab/prod/db-admin-backup`, decoy node id.
