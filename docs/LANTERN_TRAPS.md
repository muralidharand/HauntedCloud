# Lantern traps: decoys for risk that cannot be fixed

Some steps of an attack path cannot be closed by a fix. After Fix all, the Possessed Lab still has one residual step, the load balancer to the ECS service. For such a step, HauntedCloud suggests a decoy (a honeytoken) on the attacker's route, writes it as Terraform, and checks with the detection-coverage mapping that touching it would be recorded and that an alarm is wired. In the maze an approved decoy is a jack-o'-lantern. Engine code and this guide use the words decoy and honeytoken. Everything is read-only: the output is a patch for review, nothing is applied to an account.

## The decoy secret (the one kind built)
Generator `decoy-secret`, category `decoy`. It never joins a fix set, `minimalFixSet` or Fix all, and it changes no attack path, choke point or fix set.

It adds:
- `data "aws_secretsmanager_random_password"` (32 characters). The secret value is always that data source's `random_password` by reference. No literal secret is ever written.
- `aws_secretsmanager_secret` with a tempting name (for example `lab/prod/db-admin-backup`, derived from the plan's existing secret names) and the tag `hauntedcloud:decoy = "true"`, plus the `aws_secretsmanager_secret_version`.
- One `aws_iam_role_policy` on the holder allowing `secretsmanager:GetSecretValue` on the decoy only.
- The alert route (below).

The decoy is never a crown jewel (sensitivity 0), has no outgoing edge, grants no access to a real resource, and is left out of attack paths, blast radius node counts and fix cost. A resource that carries the tag but fails the shape check is treated as a normal resource and produces the warning `decoy-shape-mismatch`.

## Holder and placement
The holder is the identity the attacker holds at that point of the route: the earliest identity node on the best-ranked path through the residual step (or a chosen choke point). The decoy is readable by the holder and by nobody else. The suggestion lists every attack path that passes the holder.

If the route already has a recognised decoy readable by that holder, recorded and wired, the suggestion is rejected with `already-covered`.

## The trap rule
"A trap no log can see is no trap." A proposal is accepted only when the step that touches the decoy comes out `logged = true` in the patched scan. Otherwise it is `rejected` with `unlogged-trap`. Examples that are rejected: a trail that is disabled, an organization trail, a trail of another Region, a trail without management events, and a trail with `read_write_type = "WriteOnly"` (`GetSecretValue` is a read event, so a write-only trail never records it). The secret decoy never edits an existing trail. With no trail in the plan it adds a minimal single-region management trail and asks for the log bucket as a parameter.

## Alert wiring
Generated with every decoy: an SNS topic, a topic policy that lets EventBridge publish from this rule only, an EventBridge rule on the default bus (state `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`, source `aws.secretsmanager`, events `GetSecretValue`, `BatchGetSecretValue`, `DescribeSecret`, filtered on the secret) and a target. The optional parameter `alertEmail` adds an email subscription. Without it the card says "Nobody is subscribed yet".

The proposal is accepted only when `alertWired` is true, which needs the rule, pattern, target, topic policy and the recorded touch step. The UI says "alarm wired", never "the attacker would be stopped".

## Two metrics
- `firstLoggedStep`: the first step a log source records.
- `firstAlertedStep`: the first step that raises an alarm (a wired decoy, or a verified GuardDuty finding row).

Logged means recorded. Alerted means someone is told. They never substitute for each other, and neither feeds risk, stealth, labels, choke points or fix sets. After a decoy, the value of a path is the smaller of its own value and its decoy route's value.

## The Possessed Lab example
Residual step: load balancer to ECS service. Holder: the ECS task role (`aws_iam_role.task`), reached at step 3. Decoy route: internet, load balancer, ECS service, task role, decoy secret; the touch is step 4 and the single-region trail records it.

| Path | firstLoggedStep before | after | firstAlertedStep before | after |
| --- | --- | --- | --- | --- |
| P2 | never seen | 4 | none | 4 |
| P3 | 4 | 4 | none | 4 |

P3 was already recorded at step 4 through its own secret read, so the decoy adds the alarm and no earlier sighting. The key was derived by hand before any engine code (`fixtures/haunted-houses/possessed-lab/expected.json`, `decoySuggestions`). Manor and Asylum reach zero paths after Fix all, so they list no suggestion.

## What a decoy does not do
- It stops nothing and closes no path. It only makes a touch visible.
- EventBridge delivery is best effort, as AWS documents. The tool does not claim the alert is read.
- The generated password ends up in Terraform state like any secret value. The tool never uses it.
- The generated rule needs AWS provider >= 5.27.0 (it sets the rule `state` argument `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`). A plan whose provider constraint allows an older version is rejected (`provider-too-old`). The lab pins 6.73.0.
- In the maze, "Watch the ghost" replays the top path unless it never passes the holder. Then it replays the first listed path that does, and the notice says so (for the lab: "Replaying P2: passes the task role.").

## Not built
Optional kinds, listed in the spec as `(*)`: the decoy bucket (scoped CloudTrail data selector), the decoy access key (no verified log mapping for the use of a decoy key, so every proposal would be rejected) and the CLI listing of suggestions.

Spec files: `.kiro/specs/lantern-traps/`; shared values: `.kiro/steering/decoys.md`.
