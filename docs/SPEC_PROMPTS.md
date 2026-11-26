> These were the starting prompts. The specs evolved through review; the current specs are in .kiro/specs.

# Spec prompts — paste these into Kiro, one spec at a time

Let Kiro generate every spec (requirements → design → tasks). Judges score how well you used Kiro, so the spec files in `.kiro/specs/` should be Kiro's output, refined by you — not hand-written.

## How to run each spec in Kiro
1. In Kiro IDE, open the Kiro panel → **Specs** → **+** (or start a chat and choose Spec mode).
2. Paste the prompt for the spec. Keep the spec name exactly as given (it becomes the folder name).
3. **Requirements phase:** read them. Ask Kiro to fix anything vague. Ask for EARS format ("WHEN … THE SYSTEM SHALL …") if it isn't used. Approve.
4. **Design phase:** check it matches `graph-model.md`. Ask for diagrams (Mermaid) of data flow. Approve.
5. **Tasks phase:** make sure tasks are small, ordered, and each links to requirements. Ask Kiro to add property-based tests where the prompt lists properties. Approve.
6. Run tasks one by one. Commit after each task (small commits = proof of timeline).
7. Write 3–5 lines in `docs/KIRO_USAGE.md` about what worked or what you corrected. You'll need this for the write-up.

Build order matters: specs 1–7 are the MVP engine and loop; 8–9 make it playable; 10–13 are differentiators and polish.

---

## Spec 1 — `security-graph`
```
Create a spec named "security-graph".

Goal: the core data model and graph builder for HauntedCloud's security engine in packages/engine.

Follow the node types, edge kinds, field names and analysis definitions in #[[file:.kiro/steering/graph-model.md]] exactly.

Include:
- TypeScript types (and zod schemas) for Node, Edge, Evidence, SecurityGraph, ScanInput, ScanResult.
- A GraphBuilder that takes normalized resources (from parsers, which come in a later spec) and produces a graphology directed graph with one virtual "internet" node.
- Deterministic node IDs and stable ordering so the same input always gives the same graph.
- Serialization to/from JSON for the web app and snapshots.
- A tiny in-code example graph (internet → load balancer → EC2 → role → S3 bucket) used by tests.

Property-based tests (fast-check): determinism (same input → identical JSON), every edge's endpoints exist, JSON round-trip is lossless.

Non-goals: parsing Terraform, any analysis algorithms, any UI.
```

## Spec 2 — `iac-parsers`
```
Create a spec named "iac-parsers".

Goal: turn infrastructure files into the normalized resources consumed by the GraphBuilder from the "security-graph" spec.

Inputs, in priority order:
1. Terraform plan JSON (output of `terraform show -json plan.out`) — most accurate.
2. Raw Terraform .tf files (HCL) — best effort, unresolved references kept as unknowns.
3. CloudFormation YAML/JSON.
4. IAM JSON: standalone policy documents and the output of `aws iam get-account-authorization-details`.

AWS resource types for the MVP: aws_instance, aws_security_group (+ rules), aws_lb, aws_api_gateway_*/aws_apigatewayv2_*, aws_lambda_function, aws_lambda_function_url, aws_iam_role, aws_iam_policy, aws_iam_role_policy(_attachment), aws_iam_instance_profile, aws_iam_user, aws_s3_bucket (+ policy, public access block, ACL), aws_db_instance, aws_secretsmanager_secret, aws_kms_key, aws_cloudtrail, aws_guardduty_detector, aws_flow_log, aws_bedrockagent_agent.

Each resource keeps its source file and line for evidence. Expand IAM policies into a list of (actions, resources, effect, conditions) statements; expand wildcards against a bundled list of IAM actions.

Code must run in browser and Node (no fs inside packages/engine/src). See #[[file:.kiro/steering/tech.md]].

Property-based tests: parsing then re-serializing an IAM policy preserves effective permissions; parser never throws on malformed input (returns errors instead).
```

## Spec 3 — `haunted-houses`
```
Create a spec named "haunted-houses".

Goal: three intentionally vulnerable sample clouds in fixtures/haunted-houses/, used as demo levels AND as test fixtures.

Use fixtures/haunted-houses/manor/main.tf as the pattern (already present). Create:
- asylum (medium): unauthenticated Lambda function URL; Lambda role with iam:PassRole + lambda:CreateFunction (privilege escalation to an admin role); admin can read a Secrets Manager secret holding the prod RDS password; RDS holds customer PII. 3 paths, one shared choke point. CloudTrail without S3 data events.
- possessed-lab (hard): public chatbot backed by a Bedrock agent whose tool role can read a customer-data bucket; an ECS service with a known-vulnerable image (record image name/version only); a GitHub Actions OIDC role whose trust policy allows any repo (wildcard sub claim); a decoy-free environment; 5+ paths across AI, workload and identity.

For each house: main.tf, a README.md telling the story, and expected.json listing the expected entry points, crown jewels, attack paths (as node-ID sequences), and the choke point. Follow #[[file:.kiro/steering/safety.md]] (header comment, fake keys only).

Also produce plan.json for each house (hand-written to match `terraform show -json` shape) so the demo works without Terraform installed.
```

## Spec 4 — `attack-paths`
```
Create a spec named "attack-paths".

Goal: entry point detection, crown jewel tagging, attack path search and risk scoring, per the definitions in #[[file:.kiro/steering/graph-model.md]].

- Entry points: SG ingress 0.0.0.0/0 or ::/0 on an exposed port; public S3 (ACL or policy Principal "*") without public access block; API Gateway / Lambda URL with auth NONE; publicly accessible RDS; public snapshots.
- Crown jewels: auto-tag by type and tags (pii, customer, prod, secret) + manual pin list in ScanInput.
- Paths: Yen's k-shortest simple paths (k configurable, default 5 per jewel) on edge weight.
- Risk score per path = exposure × exploitability × impact (each 0..1, documented formulas), shown 0–100.
- Every path step returns evidence and MITRE technique.

Must reproduce expected.json for all three haunted houses (snapshot tests).

Property-based tests: every path starts at internet and ends at a crown jewel with every hop an existing edge; removing an edge never creates a new path; results are deterministic.

Additional decisions from earlier specs:
- Entry point = any node with an incoming edge from `internet`, of any kind (graph-model.md).
- Crown jewels: data/secret nodes with sensitivity >= 0.7 (tag rule in graph-model.md), plus crownJewelPins.
- Edge `confidence`: rank conditional edges as harder (e.g. effective weight + 1 for path ranking, stored weight unchanged), and mark each path as `certain` or `conditional` (conditional if any hop is). Never drop conditional paths.
- Vulnerability findings (e.g. a known CVE on a compute node) raise exploitability in the risk score; they never change edge weights or path existence.
- Collapse parallel edges between the same node pair when listing paths (e.g. read + write to one bucket = one path step listing both kinds), then implement the deferred `write` edges from iac-parsers.
- Tests compare entryPoints, crownJewels and attackPaths against every fixtures/haunted-houses/*/expected.json. chokePoints and minimalFixSet belong to the blast-radius spec.

```

## Spec 5 — `blast-radius`
```
Create a spec named "blast-radius".

Goal: blast radius and choke point analysis.

- blastRadius(nodeId, options): BFS over attacker edges; returns reached nodes with hop distance, total sensitivity, and the subset that are crown jewels. Option maxHops.
- "What if this key leaks?": the same function accepts any identity/credential node; expose a convenience API leakSimulation(identityId).
- chokePoints(): rank edges and nodes by how many current attack paths they break if removed; tie-break by estimated fix cost; return top N with "closes X of Y paths".

Property-based tests: adding an edge never shrinks a blast radius; the blast radius always contains direct successors; removing the top choke point never increases the number of paths.
```

## Spec 6 — `security-rules`
```
Create a spec named "security-rules".

Goal: a rule pack of ~30 rules across NET, IAM, DATA, SEC, LOG domains, plus the IAM privilege-escalation and toxic-combination analyses.

Follow #[[file:.kiro/steering/security-rules.md]] for severity, evidence, MITRE/CIS mapping and the minimum escalation pattern list. Follow #[[file:.kiro/steering/structure.md]] for rule file shape and naming (HC-<DOMAIN>-<NNN>).

Toxic combinations examples: public entry + critical CVE + role with read on a crown jewel; Lambda URL auth NONE + role with iam:PassRole; S3 public + contains PII tag.

Generate a rule catalog page docs/rules.md from rule metadata.

Each rule gets a test that runs against all three haunted houses and asserts expected findings.
```

## Spec 7 — `remediation-loop`
```
Create a spec named "remediation-loop".

Goal: Detect → Trace → Defend → Validate. For a chosen choke point or finding, propose the minimal Terraform fix, let the user approve, then re-scan and prove the result.

- Fix generators per fix type (restrict SG CIDR, remove/scope IAM action, add condition, add aws_s3_bucket_public_access_block, set Lambda URL auth to AWS_IAM, disable public RDS).
- Output a unified diff against the user's original files, plus a patched in-memory model.
- validate(before, after): paths closed, new paths opened, blast radius change, risk change, required-access check.
- Never delete resources; never touch live cloud. See #[[file:.kiro/steering/safety.md]].

Property-based tests: applying any proposed fix never increases total risk; validate() of a no-op patch reports zero change.
```

## Spec 8 — `maze-game`
```
Create a spec named "maze-game".

Goal: the playable maze in apps/web using Phaser 3, generated from a ScanResult.

Follow #[[file:.kiro/steering/game-design.md]] for the theme mapping, layout rules, modes and accessibility.

MVP scope: deterministic maze generation from the graph; Haunt mode (player starts at a haunted door, moves room to room along attacker edges, fog of war, picks up keys, reaches the golden pumpkin); animated ghost trail for the top path; red fog animation for blast radius; clicking a room opens its evidence panel; keyboard controls.

The game reads engine output only; it never computes security results itself.
```

## Spec 9 — `app-shell`
```
Create a spec named "app-shell".

Goal: the Next.js app around the game: landing page with the three haunted houses, upload (plan JSON / .tf / CFN / IAM JSON, processed in-browser), the side panel (path list, steps with evidence, risk, blast radius, stealth), the "Cast exorcism" flow with diff review and approve, before/after results, and a "Lights on" analyst view using Cytoscape.js.

Must work with no login and no network for the built-in houses. Deployable to Vercel or Amplify.
```

## Spec 10 — `detection-coverage`  (signature differentiator)
```
Create a spec named "detection-coverage".

Goal: "Can your logs see the ghost?" For each attack path step, decide whether it would be logged/alerted given the logging nodes found (CloudTrail management vs data events, GuardDuty, VPC flow logs, S3 access logs). Fill edge.logged, compute a stealth score per path (share of unlogged steps), and recommend the cheapest logging change that makes the path visible.

UI: unlogged steps render as invisible ghosts in the maze and are flagged in the side panel.
```

## Spec 11 — `lantern-traps`  (signature differentiator)
```
Create a spec named "lantern-traps".

Goal: deception. For each top choke point, suggest a honeytoken or decoy placed on the attacker's path (fake access key in an obvious place, decoy bucket like "backups-prod", fake secret), plus the alert wiring (CloudTrail + EventBridge rule on any use). Output ready Terraform for review. Show placed traps as jack-o'-lanterns in the maze; replaying the ghost along the path shows the trap firing.

Decoys must be clearly marked as decoys in tags and must never grant real access.
```

Prompt used for the `lantern-traps` run (required path: the secret decoy; the bucket and access key decoys and the CLI listing are optional `(*)`):
```
Create a spec named "lantern-traps".
Goal: deception for risk that can't be fixed. For residual steps and top choke points, suggest a decoy (honeytoken) placed on the attacker's route, generate it as Terraform through the existing remediation framework (category "decoy", never part of a fix set or Fix all), and prove it would catch the attacker with the detection-coverage mapping: the step that touches the decoy must be logged, with alert wiring (EventBridge rule and SNS topic) generated with it. A decoy whose touching step would not be logged is rejected. Report firstLoggedStep and firstAlertedStep before and after per path. Decoys are tagged hauntedcloud:decoy = "true", grant no real access and are never a crown jewel. Engine terms only; jack-o'-lantern only in packages/theme and the UI. Validation by property tests: no new reachability of real nodes, no path to a real crown jewel, no real edge changed. UI: analyst view with Check and Approve; maze lantern lit by "Watch the ghost". Fixtures: possessed-lab gets a hand-written suggestion for the residual lb -> ecs route. Playwright: approve, replay, see the lantern light.
```## Spec 12 — `crypt-keeper-narrator`
```
Create a spec named "crypt-keeper-narrator".

Goal: plain-language narration of paths and fixes via Amazon Bedrock, in a short spooky storyteller voice, with a templated fallback when AI is off. Input is structured engine output only. Narration never changes findings. Add a token/cost budget and caching per path.
```

## Spec 13 — `cli-and-pr-bot`
```
Create a spec named "cli-and-pr-bot".

Goal: real-time use in teams.
- apps/cli: `haunted scan <path>` prints entry points, top paths, choke point; `--json` output; exit code non-zero when a critical path exists; `--watch` re-scans on file save.
- apps/action: GitHub Action that scans the Terraform plan in a pull request, compares with the base branch, and comments "This PR opens N new haunted doors" with the paths and links.
```
