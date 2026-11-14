---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/analysis/**", "packages/engine/src/scoring/**", "packages/engine/src/parsers/aws/**", "packages/engine/test/analysis/**", "apps/**/analyst/**/*.ts", "apps/**/game/**/*.ts"]
---

# Attack path ranking and risk scoring (shared values)

Every analysis, test and UI must use exactly these values. Change one only by updating this file first. Node and edge vocabulary stays in `graph-model.md`. Code: constants live only in `packages/engine/src/scoring/constants.ts`; nothing else may hard-code them.

## Internet exposure sources (what creates an `internet -> X` edge)
Declared by the AWS mapper/linker through `fromInternet`, always with evidence (file, line, the attribute or statement). The edge kind is the real kind of the exposure (never `network` for a non-network exposure).

| Source | Edge kind | Target node | Rule |
| --- | --- | --- | --- |
| Security group ingress | `network` | the compute / entry node that uses the group | An ingress rule with CIDR `0.0.0.0/0` or IPv6 `::/0`. Every port range and the "all traffic" protocol count; the ports are written into the evidence. |
| Load balancer | `network` | the `entry` node | Internet-facing (not `internal`) and its security group is world-open |
| API Gateway (REST, HTTP) | `invoke` | the `entry` node | A method / route whose authorization is `NONE` (REST) or `NONE` (HTTP route). Authorizer, IAM, Cognito or JWT = not exposed |
| Lambda function URL | `invoke` | the `entry` node | `authorization_type = NONE` |
| S3 bucket public by ACL | `read` | the bucket | ACL `public-read` or `public-read-write`, and no effective public access block |
| S3 bucket public by policy | `read` | the bucket | An `Allow` statement with Principal `*` (or `{"AWS": "*"}`) and no condition, and no effective public access block |
| RDS instance | `network` | the instance | `publicly_accessible = true` (a known `true`). The edge is `certain` when an attached security group is world-open or the groups are not in the plan; `conditional` when the groups are in the plan and none is world-open. Unknown: `conditional` |
| Public snapshot | `read` | the snapshot node (`data`) | EBS snapshot with a create-volume permission for group `all`; RDS snapshot shared with `all`. The Terraform AWS provider has no argument that sets group `all` (account ids only), so a Terraform plan never produces this; `isPublicSnapshot` in `exposure.ts` is for live / CLI JSON sources and is not wired to `plan.json` |
| OIDC trust, chatbot | `assume`, `prompt` | as in `iac-parsing.md` | Already implemented; unchanged |

### World-open port findings
For a world-open security group rule (CIDR `0.0.0.0/0` or `::/0`) the edge always exists (every port range counts as exposure). The mapper additionally adds findings to the node that receives the `internet` edge:
- `net:admin-port-open:<port>` for each port in `ADMIN_PORTS` = [22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200] that lies inside the rule's port range (`from_port <= port <= to_port`). One finding per port, per node, de-duplicated.
- `net:all-ports-open` when the rule's protocol is `-1` (all traffic) or its range is 0 to 65535. Such a rule gets ONLY this finding, not the per-port admin findings (it already implies them). An explicit range that covers some admin ports (for example 20-3400) still gets `net:admin-port-open:<port>` for each covered port.
- `net:service-port-open` when a world-open tcp/udp rule (not an all-ports rule) covers at least one port that is NOT in `ADMIN_PORTS` (for example 80, 443, 8080, or a range such as 20-3400). It marks a public service and is read only by the fix cost rubric (`security-rules.md`, FC-10 and FC-11). It does NOT raise exploitability and never changes edge existence, weight or confidence.
The list and the finding ids live only in `parsers/aws/facts.ts` (`ADMIN_PORTS`, `NET_ALL_PORTS_OPEN`, `adminPortFact`, `NET_SERVICE_PORT_OPEN`). `net:all-ports-open` and `net:admin-port-open:<port>` only raise exploitability (below); no port finding changes edge existence, weight or confidence.

- Public access block: `aws_s3_bucket_public_access_block` for the bucket. A route is blocked when EITHER of its two flags is a known `true` (ACL route: `block_public_acls`, `ignore_public_acls`; policy route: `block_public_policy`, `restrict_public_buckets`). A flag that is Unknown counts as "not blocking" and adds the finding `unknown:<flag>`. A missing block resource means "no block".
- An Unknown exposure value never counts as safe: the edge is emitted with `confidence: 'conditional'` and the finding `unknown:<attribute>` is added. Exception kept from the first parser spec: an Unknown `internal` on a load balancer or Unknown `associate_public_ip_address` on an instance gives the finding only and no edge.

## Entry points
Defined in `graph-model.md` and implemented only by `listEntryPoints` in `analysis/basics.ts`. This spec adds `edgeKind` and edges: for each entry point the result lists every `internet -> node` edge; the primary kind is chosen by the collapse rule below.

## Crown jewels
`listCrownJewels` in `analysis/basics.ts` (sensitivity rule in `graph-model.md`). No new rule.

## Edge ranking weight (conditional edges are harder)
```
effectiveWeight(edge) = edge.weight + (edge.confidence === 'conditional' ? CONDITIONAL_PENALTY : 0)
CONDITIONAL_PENALTY = 1
```
The stored `edge.weight` never changes. `totalWeight` of a path is the sum of STORED weights of its primary edges (this is what `expected.json` records). `rankWeight` is the sum of effective weights and is used only for ordering.

## Parallel edge collapse (one step per node pair)
Edges with the same `(from, to)` and different `kind` form ONE step.
- Step edges are sorted by `(effectiveWeight, kind)` with code-unit order on `kind`. The first is the primary edge: its kind, technique, weight and evidence are the step's headline values.
- The step's search weight is the primary edge's effective weight (the minimum over its edges).
- Step confidence is `certain` if ANY of its edges is `certain`, else `conditional`.
- A step lists all its edges (kind, technique, weight, confidence, evidence, logged), in the same order. `expected.json` `edgeKinds` holds the primary kinds.
- Collapse never changes path existence: the set of node sequences is the same with or without it.

## Path order and ids
Ordered by `rankWeight` ascending, then `nodes.join('>')` in code-unit order; ids `P1`, `P2`, ... in that order, assigned after merging the per-jewel lists. For graphs without conditional edges this equals the `totalWeight` order in `haunted-houses.md`.

## Path confidence
`certain` when every step is `certain`; `conditional` when any step is `conditional`. Conditional paths are never dropped.

## Risk score (per path)
`risk = exposure x exploitability x impact`, each factor in 0..1, shown as `score = round(100 x risk)` (integer 0..100). Every factor is rounded to 4 decimals before multiplying so results do not depend on float noise.

| Constant | Value |
| --- | --- |
| `CONDITIONAL_PENALTY` | 1 |
| `CONDITIONAL_FACTOR` | 0.8 |
| `VULN_RAISE` | 0.5 |
| `ADMIN_PORT_RAISE` | 0.3 |
| `ALL_PORTS_RAISE` | 0.4 (must stay >= `ADMIN_PORT_RAISE`) |
| `MAX_STEP_WEIGHT` | 10 (same as the weight limit in `graph-model.md`) |

- **exposure** = `exposure` attribute of the entry point node (the first node after `internet`), clamped to 0..1. The AWS mapper does not set a numeric exposure (it records exposure facts as findings), so the attribute is 0 for every node today; the `internet` edge itself proves exposure, so exposure = 1 whenever the node's attribute is 0. A source that knows a partial exposure may set a value above 0.
- **ease** = `clamp01(1 - (meanEffectiveWeight - 1) / (MAX_STEP_WEIGHT - 1))` where `meanEffectiveWeight = rankWeight / hops`. Weight 1 per step = 1.0, weight 10 per step = 0.
- **exploitability** = `easeRaised` x (path conditional ? `CONDITIONAL_FACTOR` : 1), where `easeRaised = ease + (1 - ease) x raise` and `raise = 1 - (1 - VULN_RAISE if vulnerability)(1 - ADMIN_PORT_RAISE if admin port)(1 - ALL_PORTS_RAISE if all ports)` (each factor is 1 when its condition is false, so `raise` is 0 when none applies). Conditions: `vulnerability` = at least one node on the path has a vulnerability finding; `admin port` = the entry point node has at least one `net:admin-port-open:<port>` finding; `all ports` = the entry point node has `net:all-ports-open`. Raises apply ONCE PER FINDING TYPE, not per finding: three `net:admin-port-open` findings raise by `ADMIN_PORT_RAISE` once (0.3, not 0.9), and several vulnerability findings raise by `VULN_RAISE` once. Different types stack as in the formula and never reach 1.
- **impact** = `max(sensitivity of the last node, CROWN_JEWEL_THRESHOLD)`. A pinned node with sensitivity 0 is still a crown jewel and gets the threshold as its impact.

### Vulnerability findings
A node finding is a vulnerability finding when it matches `/\bCVE-\d{4}-\d{4,}\b/i` or starts with `vuln:`. Defined once in `scoring/risk.ts` (`isVulnerabilityFinding`). The AWS mapper produces the finding from the scanner tag: a `compute` node with a tag `scanner_finding` (value = advisory id) gets the finding `vuln:<value>` (`VULN_TAG_KEY`, `vulnFact` in `parsers/aws/facts.ts`); the tag stays on the node. Raises apply once per finding type, however many vulnerability findings the path has. Vulnerability findings and the `net:` port findings only raise `exploitability`. They never change edge weights, `rankWeight`, path existence or path order.

## Required properties (fast-check) for this spec
Adds to the six in `graph-model.md`:
7. Yen's result equals brute-force simple-path enumeration (same weights; same paths when the cutoff weight is not tied).
8. Adding a vulnerability or `net:` port finding never changes the path list and never lowers any score. More open ports never lower a score, and `net:all-ports-open` scores at least as high as any single admin port finding on the same path.
9. Marking an edge `conditional` never removes a path, and never changes the set of node sequences. Stored edge weights never change; only which of several parallel edges is primary can, so a step with one edge keeps its weight.
10. Adding an edge of a different kind between nodes that already have an edge never adds a path (collapse).
11. Every score is an integer in 0..100 and every factor is in 0..1.
