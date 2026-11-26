---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/**/*.ts", "apps/**/game/**/*.ts", "apps/**/analyst/**/*.ts"]
---

# Security graph model (shared vocabulary)

All modules must use exactly these node and edge types. Add a new type only by updating this file first.

## Nodes
| type | Examples | Notes |
| --- | --- | --- |
| `internet` | The single virtual INTERNET node | Source of all external attacks |
| `entry` | Load balancer, API Gateway stage, Lambda function URL, public IP | Exposure computed by analysis |
| `compute` | EC2 instance, ECS task, EKS pod, Lambda function | Can carry an attached role |
| `identity` | IAM role, IAM user, instance profile, OIDC provider | |
| `policy` | IAM managed / inline policy | Expanded into edges, kept for evidence |
| `data` | S3 bucket, RDS instance, DynamoDB table, EBS snapshot | Carries `sensitivity` 0..1 |
| `secret` | Secrets Manager secret, SSM SecureString, KMS key, hard-coded key | Crown jewel by default |
| `ai` | Bedrock agent, SageMaker endpoint, chatbot | Can carry a tool role |
| `logging` | CloudTrail trail, GuardDuty detector, flow logs config | Used by detection coverage |

Every node: `{ id, type, subtype, name, source: { file, line }, tags, exposure (0..1), sensitivity (0..1), findings: string[] }`, plus the optional `decoy: true` (`lantern-traps`, `decoys.md`): a recognised decoy has sensitivity 0, is never a crown jewel or entry point, has no outgoing edge, and is excluded from attack paths, choke points, the fix set, reachability counts and blast radius node counts (the blast radius result gains the optional `decoyCount`). Properties 23 to 29 of `decoys.md` add to the list below.

## Edges (directed: attacker at `from` can reach `to`)
| kind | Meaning | Typical MITRE ATT&CK |
| --- | --- | --- |
| `network` | Network reachability (SG/NACL/route allows traffic) | T1190 Exploit Public-Facing Application |
| `runs-as` | Compute runs with this identity (instance profile, task role, Lambda role) | T1552.005 Cloud Instance Metadata API |
| `assume` | Identity can `sts:AssumeRole` into another identity | T1078.004 Valid Accounts: Cloud Accounts |
| `pass-role` | Identity can pass a role to a service it can create/update | T1548 Abuse Elevation Control |
| `escalate` | Identity can grant itself more permissions | T1098 Account Manipulation |
| `read` | Identity can read data/secret | T1530 Data from Cloud Storage |
| `write` | Identity can modify data/compute | T1565 Data Manipulation |
| `invoke` | Identity or AI can call a function/agent | T1648 Serverless Execution |
| `credential` | Node holds a credential that grants access to the target (an identity or a data store), e.g. a key in an env var or a database password in a secret | T1552 Unsecured Credentials |
| `prompt` | Untrusted input can steer an AI node | (OWASP LLM01 Prompt Injection) |

Every edge: `{ from, to, kind, technique, weight (difficulty, >0), confidence: 'certain' | 'conditional', evidence: { file, line, statement }, logged: boolean | null }`.
- `weight`: 1 = trivial, 5 = needs a known exploit, 10 = hard. Lower weight = easier for attacker.
- `confidence`: `certain` (default) when the source proves the edge exists; `conditional` when the edge exists only if a condition holds that the engine cannot evaluate (for example an IAM `Condition`, a policy variable). Conditional edges are still edges: analyses treat them as present, and may report a path as conditional when any of its edges is. Never encode this in `weight` or in the `evidence.statement` text.
- When duplicate `(from, to, kind)` edges merge, the result is `certain` if any duplicate is `certain`.
- `logged`: whether this step would appear in logs: `true`, `false`, or `null` = unknown. Filled only by the detection analysis (`detection-coverage.md`), after the graph is built; never part of edge identity, weight or confidence. Parsers and builders leave it `null`.

### Default edge weights
One table, defined in a single config module (`packages/engine/src/graph/weights.ts`). Rules may override the weight per edge, but it must stay > 0 (and ≤ 10). Nothing else may hard-code weights.

| kind | default weight |
| --- | --- |
| `network` | 1 |
| `credential` | 1 |
| `read` | 1 |
| `write` | 1 |
| `runs-as` | 2 (IMDSv1 enabled = 1, IMDSv2 required = 3) |
| `assume` | 2 |
| `invoke` | 2 |
| `pass-role` | 3 |
| `escalate` | 3 |
| `prompt` | 3 |

### Unknown line numbers
`source.line` and `evidence.line` are integers ≥ 0. `0` means "unknown line" (for example resources read from a live account, which have no file lines). Real lines start at 1.

### Sensitivity rule
- `sensitivity` (0..1, default 0) is allowed on ALL node types.
- Tag rule: a `data` node whose tags contain `pii`, `customer` or `secret` (in a tag key or a tag value, case-insensitive substring match) gets sensitivity 0.9, unless the resource declares a higher value. Tags on other node types do not set sensitivity.
- Prod rule: a `data` or `secret` node whose tags contain the token `prod` or `production` (in a tag key or a tag value, case-insensitive, WHOLE token: the text is split on non-alphanumeric characters, so `environment=prod` and `prod-eu` match but `product` and `nonprod` do not) gets sensitivity 0.5. This is below the crown jewel threshold on purpose: a `prod` tag alone never makes a crown jewel.
- Tag rules combine with max (`pii` + `prod` = 0.9). A resource may still declare a higher value.
- Every `secret` node has sensitivity 0.9 by default, regardless of tags.
- Automatic crown jewel tagging considers only `data` and `secret` nodes with sensitivity ≥ 0.7.
- Any node can be a crown jewel by manual pin (`ScanInput.crownJewelPins`, a list of node IDs or resource addresses), e.g. a database running on an EC2 instance.
- Code: the rule, its words and both thresholds are defined only in `packages/engine/src/graph/sensitivity.ts` (`defaultSensitivity`, `CROWN_JEWEL_THRESHOLD`). The GraphBuilder does not apply it; each source (parser) calls `defaultSensitivity` when it builds a NormalizedResource. Analyses use `CROWN_JEWEL_THRESHOLD`, never a literal 0.7.

## Analysis definitions
- Entry point: ANY node with an incoming edge from `internet`, of any kind (`network`, `invoke`, `read`, `assume`, `prompt`). Examples: an EC2 instance (`network`), a Lambda function URL (`invoke`), a public bucket (`read`), a CI role whose OIDC trust allows any repository (`assume`), a public chatbot (`prompt`). The node's type does not matter (an `identity` node can be an entry point). Edges from `internet` are declared with `fromInternet` and must carry evidence (for example the wildcard `sub` condition); never model a non-network exposure as a `network` edge.
- Crown jewel: `data` or `secret` node with sensitivity ≥ 0.7, or any node manually pinned via `crownJewelPins`.
- Network edge into a compute node: a `network` edge into a `compute` node assumes the service can be compromised. Vulnerability evidence (for example a known-vulnerable image) is carried as node `findings` and raises the path's risk through the exploitability rules of `risk-scoring.md` (there is no separate toxic-combination analysis), not through edge weight.
- Attack path: simple path from `internet` to a crown jewel; rank with Yen's k-shortest paths on `weight`.
- Blast radius of node N: all nodes reachable from N over attacker edges (BFS), returned with hop distance and summed sensitivity.
- Hop distance: the number of edges on the fewest-edge route from a start node (default `internet`) to a node, following edge direction, over all edges (certain and conditional, any kind). The start node is 0. Unreachable nodes have no distance (absent, not `Infinity`). Defined once in `packages/engine/src/analysis/basics.ts` (`hopDistances`), together with `listEntryPoints` and `listCrownJewels`; the attack-paths and blast-radius specs reuse them.
- Choke point: edge (or node) whose removal disconnects the most attack paths; tie-break by lowest fix cost. Ranking is over the current attack paths ("closes X of Y paths"). Edges and nodes are two separate ranked lists. A candidate edge is a path step (all parallel edges between one node pair) costed at the max of its kinds (`security-rules.md`, "Fix cost rubric"). A node candidate closes the paths that pass through it; `internet` is never a candidate.
- Blast radius result: `{ start, nodes[{ node, type, hops, sensitivity, via }], totalSensitivity, crownJewels, maxHops, truncated }`. The start node is excluded. `totalSensitivity` is a plain sum (not capped at 1). Uses every edge, certain or conditional, of every kind (same set as `hopDistances`).
- Leak simulation: blast radius of an `identity` node, a `secret` node, or any node with an outgoing `credential` edge; other nodes are an error.
- Minimal fix set: the minimum-cost edge cut between `internet` and the set of all crown jewels over the WHOLE graph (max-flow / min-cut on steps, capacity = step fix cost), not only over the listed top-k paths. After removing it, no route from `internet` reaches any crown jewel.
- Required access (`ScanInput.requiredAccess`): a step that holds a required `(from, to, kind)` edge is never part of the minimal fix set (it cannot be cut, because the workload needs it). When no cut avoids required access, the result is the cheapest cut anyway, flagged `removesRequiredAccess: true`, so the user sees what would have to change. Choke point rankings are not affected by required access.

## Required properties (fast-check)
1. Adding an edge never shrinks any blast radius.
2. Removing an edge never creates a new attack path.
3. Every reported path starts at `internet` and ends at a crown jewel, with every hop an existing edge.
4. Applying a proposed remediation never increases total risk.
5. Blast radius of N always contains N's direct successors.
6. Scan is deterministic: same input → identical output (ordering included).

## Attack path ranking and scoring (summary)
Details, constants and formulas are in `risk-scoring.md`. In short: parallel edges between one node pair collapse into one path step; paths are ranked with Yen's k-shortest on `weight + 1 for conditional edges` (stored weights never change); each path is `certain` or `conditional`; risk = exposure x exploitability x impact (0..1 each), shown 0 to 100. `ScanOptions.kPathsPerJewel` defaults to 5.
