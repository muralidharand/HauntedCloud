# Design Document

## Overview

This design adds the first analysis to `packages/engine`: entry points, crown jewels, attack paths and risk scores, exposed through `scan()`. Vocabulary follows `graph-model.md`; every weight, factor, formula and exposure source follows `risk-scoring.md`. The analysis is a pure function of the `SecurityGraph` plus options, so it runs unchanged in Node and in the browser.

### Design decisions

- **Reuse `basics.ts`.** `listEntryPoints` and `listCrownJewels` stay the only implementations. New code adds the edge detail and the reason on top of them.
- **Search on a collapsed graph.** Parallel edges between one node pair become one step before the search (`risk-scoring.md`). Yen then works on a simple directed graph with one weight per pair, so a read + write pair cannot produce two paths.
- **Rank on effective weight, report stored weight.** Conditional edges cost +1 while ranking only. `totalWeight` (sum of stored primary weights) is what `expected.json` records; `rankWeight` orders the list.
- **Yen is run per jewel, then merged.** This gives "k per jewel" and keeps each jewel's list independent. Ids are assigned after the merge and sort.
- **Own Yen implementation, no graph library for the search.** `graphology-shortest-path` has no k-shortest simple paths. A small, array-based Dijkstra and Yen (about 150 lines) keeps determinism under our control (explicit tie-breaks) and avoids copying the graph for each spur search.
- **Risk is separate from search.** `scoring/risk.ts` takes a finished path and the graph; it never influences which paths exist (Requirement 5.9).
- **Vulnerability and port findings only touch exploitability.**

### Decisions on the two earlier open points
1. **`prod` tag.** Added to `graph-model.md` and `graph/sensitivity.ts` (done before this spec's tasks): whole-token `prod` / `production` on a `data` or `secret` node gives 0.5, below the 0.7 threshold, combined with max. Whole-token matching (split on non-alphanumerics) is used so `product-catalog` and `nonprod` do not match. The three answer keys' `crownJewels` and the parser snapshots did not change (every `prod` data node in the fixtures is also tagged `pii`).
2. **Ports.** Every world-open port range creates the edge. `ADMIN_PORTS` and the findings `net:admin-port-open:<port>` and `net:all-ports-open` are defined in `parsers/aws/facts.ts` and documented in `security-rules.md` and `risk-scoring.md`. They only raise exploitability.

## Architecture

```mermaid
flowchart LR
  P[plan.json] --> MAP[AWS mapper + linker]
  MAP -->|fromInternet edges, read/write edges| G[SecurityGraph]
  G --> EP[listEntryPoints / entry detail]
  G --> CJ[listCrownJewels / reason]
  G --> COL[collapse parallel edges]
  COL --> Y[Yen k-shortest per jewel]
  Y --> MERGE[merge, sort, assign ids]
  MERGE --> STEPS[build steps: evidence, technique, confidence]
  STEPS --> RISK[risk score]
  EP --> R[ScanResult]
  CJ --> R
  RISK --> R
```

### Package layout (per `structure.md`)

```
packages/engine/src/
├── analysis/
│   ├── basics.ts           # existing: listEntryPoints, listCrownJewels, hopDistances
│   ├── entry-points.ts     # describeEntryPoints(graph) -> EntryPoint[]
│   ├── collapse.ts         # collapseEdges(graph) -> CollapsedGraph (steps per node pair)
│   ├── k-shortest.ts       # dijkstra + yen on CollapsedGraph, deterministic
│   ├── attack-paths.ts     # analyzeAttackPaths(graph, pins, options) -> AttackPathAnalysis
│   └── types.ts            # EntryPoint, CrownJewel, PathStep, AttackPath (+ zod schemas)
├── scoring/
│   ├── constants.ts        # CONDITIONAL_PENALTY, CONDITIONAL_FACTOR, VULN_RAISE, MAX_STEP_WEIGHT
│   └── risk.ts             # isVulnerabilityFinding, scorePath
└── parsers/aws/
    ├── exposure.ts         # internet exposure derivations (one function per source)
    └── action-classes.ts   # + write probe actions
```

`structure.md` lists `analysis/entry-points.ts` and `analysis/attack-paths.ts`; `collapse.ts`, `k-shortest.ts` and `types.ts` are new helper modules under `analysis/`.

## Components and Interfaces

### types.ts

```ts
export const EdgeDetailSchema = z.object({
  kind: EdgeKindSchema,
  technique: z.string(),
  weight: z.number(),                      // stored weight
  confidence: EdgeConfidenceSchema,
  evidence: EvidenceSchema,
  logged: z.boolean().nullable(),
}).strict();

export const EntryPointSchema = z.object({
  node: z.string(),
  edgeKind: EdgeKindSchema,                // primary kind
  edges: z.array(EdgeDetailSchema).min(1),
  confidence: EdgeConfidenceSchema,
  techniques: z.array(z.string()),
}).strict();

export const CrownJewelSchema = z.object({
  node: z.string(),
  reason: z.enum(['sensitivity', 'pin', 'both']),
  sensitivity: z.number(),
}).strict();

export const PathStepSchema = z.object({
  from: z.string(), to: z.string(),
  kind: EdgeKindSchema,                    // primary
  technique: z.string(),                   // MITRE ATT&CK id or 'OWASP LLM01'
  weight: z.number(),                      // stored weight of the primary edge
  confidence: EdgeConfidenceSchema,        // step: certain if any edge is certain
  evidence: EvidenceSchema,                // primary edge evidence
  logged: z.boolean().nullable(),
  edges: z.array(EdgeDetailSchema).min(1), // all collapsed edges, primary first
}).strict();

export const RiskSchema = z.object({
  exposure: z.number(), exploitability: z.number(), impact: z.number(),
  score: z.number().int().min(0).max(100),
}).strict();

export const AttackPathSchema = z.object({
  id: z.string().regex(/^P[1-9][0-9]*$/),
  jewel: z.string(),
  entryPoint: z.string(),
  nodes: z.array(z.string()).min(2),
  edgeKinds: z.array(EdgeKindSchema),      // primary kinds, length nodes - 1
  steps: z.array(PathStepSchema).min(1),
  totalWeight: z.number(),                 // sum of stored primary weights
  rankWeight: z.number(),                  // sum of effective weights
  confidence: EdgeConfidenceSchema,        // certain | conditional
  risk: RiskSchema,
}).strict();
```

`AnalyzedScanResultSchema = ScanResultSchema.extend({ entryPoints, crownJewels, attackPaths })` (defined in `analysis/types.ts` to avoid an import cycle with `model.ts`) adds the three arrays, defaulting to `[]` so older serialized results still parse; `scan()` returns `AnalyzedScanResult`. `ScanOptionsSchema.kPathsPerJewel` default changes 3 to 5 (also the object default in `ScanInputSchema`). The security-graph snapshot for the example scan only changes if it prints options; regenerate that one snapshot if so.

### collapse.ts

```ts
export interface CollapsedStep {
  from: string; to: string;
  edges: Edge[];                 // sorted by (effectiveWeight, kind) code-unit
  primary: Edge;                 // edges[0]
  searchWeight: number;          // effectiveWeight(primary)
  confidence: 'certain' | 'conditional';
}
export interface CollapsedGraph {
  nodes: string[];                                   // sorted
  out: ReadonlyMap<string, readonly CollapsedStep[]>; // successors sorted by `to`
  step(from: string, to: string): CollapsedStep | undefined;
}
export function effectiveWeight(edge: Edge): number;  // weight + CONDITIONAL_PENALTY if conditional
export function collapseEdges(graph: SecurityGraph): CollapsedGraph;
```

Self-loops are dropped (a simple path never uses them). Edges whose endpoints are missing from `nodes` are ignored (the builder already forbids them).

### k-shortest.ts

```ts
export interface RawPath { nodes: string[]; weight: number }   // weight = sum of searchWeight
export function kShortestSimplePaths(
  g: CollapsedGraph, source: string, target: string, k: number,
): RawPath[];   // sorted by (weight, nodes.join('>')), at most k, all simple
```

Algorithm (Yen):
1. `A[0]` = Dijkstra shortest path. If none, return `[]`.
2. For i from 1 to k-1: for each spur node on `A[i-1]` (index j), the root is `A[i-1].nodes[0..j]`. Remove the edges leaving the spur node that are used by any path in `A` sharing the same root, and remove every root node except the spur node. Run Dijkstra spur -> target on what remains. Candidate = root + spur path; add it to the candidate set `B` (deduplicated by `nodes.join('>')`).
3. Move the best candidate of `B` (by `(weight, nodes.join('>')`) to `A`. Stop when `B` is empty or `A` has k paths.
4. Return `A` sorted by `(weight, nodes.join('>')`.

Removed edges and nodes are tracked in `Set`s passed to Dijkstra; the graph is never copied. Dijkstra uses a binary heap keyed by `(distance, node id)`, and relaxes in sorted successor order, so ties resolve identically on every run. Weights are positive (`> 0`), so Dijkstra is valid. Weights are sums of small decimals; they are compared exactly (the weights of `weights.ts` are integers, overrides are finite numbers; sums are used as-is and printed unrounded in tests, not rounded in the algorithm).

Tie note: with equal-weight alternatives at the k-th position, Yen with this tie-break is deterministic but not guaranteed to pick the lexicographically smallest tied path. The guarantee is: the k returned weights are the k smallest weights. That is why the brute-force property compares weights always and node sequences only when the cutoff weight is untied. The fixtures have fewer than 5 paths per jewel, so ties at the cutoff do not occur there.

Performance: `O(k x |path| x (E log V))` per jewel. With k = 5, paths of about 10 hops, graphs of about 2000 edges and a handful of jewels, this is a few milliseconds per jewel. A jewel count above 50 is still fast. A test builds a synthetic 500-resource graph and asserts the full analysis under 1 second in Node (the 3-second browser budget leaves room).

### attack-paths.ts

```ts
export interface AttackPathAnalysis {
  entryPoints: EntryPoint[];
  crownJewels: CrownJewel[];
  attackPaths: AttackPath[];
}
export function analyzeAttackPaths(
  graph: SecurityGraph,
  pins: readonly string[],
  options?: { kPathsPerJewel?: number },
): AttackPathAnalysis;
```

Steps:
1. `entryPoints = describeEntryPoints(graph)`; `crownJewels = describeCrownJewels(graph, pins)` (reason from sensitivity and pin membership).
2. `cg = collapseEdges(graph)`.
3. For each jewel `j` (sorted) other than `internet`: `raw = kShortestSimplePaths(cg, 'internet', j, k)`.
4. Convert each `RawPath` to a draft path: steps from `cg.step(a, b)`, `edgeKinds` from primary kinds, `totalWeight` = sum of primary stored weights, `rankWeight` = `raw.weight`, `confidence` from steps.
5. Merge all drafts, sort by `(rankWeight, nodes.join('>')`), assign ids `P1..Pn`, attach `risk = scorePath(draft, graph)`.

A path to jewel A that passes through jewel B appears only in A's list, as its own path; the path that stops at B is in B's list.

### risk.ts

```ts
export function isVulnerabilityFinding(finding: string): boolean;   // /\bCVE-\d{4}-\d{4,}\b/i or /^vuln:/i
export function scorePath(draft: DraftPath, nodes: ReadonlyMap<string, Node>): Risk;
```

Formulas (also in `risk-scoring.md`):

```
exposure       = clamp01(entryNode.exposure) ; if that is 0 -> 1 (an internet edge proves exposure)
meanWeight     = rankWeight / (nodes.length - 1)
ease           = clamp01(1 - (meanWeight - 1) / (MAX_STEP_WEIGHT - 1))
raise          = 1 - (vuln ? 1-VULN_RAISE : 1) * (adminPort ? 1-ADMIN_PORT_RAISE : 1) * (allPorts ? 1-ALL_PORTS_RAISE : 1)
easeRaised     = ease + (1 - ease) * raise
exploitability = easeRaised * (path is conditional ? CONDITIONAL_FACTOR : 1)
(vuln: a vulnerability finding on any path node; adminPort / allPorts: a net: finding of that type on the entry point node. Each type counts once however many findings it has: 3 admin ports raise by 0.3, not 0.9. ADMIN_PORT_RAISE 0.3, ALL_PORTS_RAISE 0.4.)
impact         = max(jewel.sensitivity, CROWN_JEWEL_THRESHOLD)
score          = round(100 * r4(exposure) * r4(exploitability) * r4(impact))      r4 = round to 4 decimals
```

Worked example, manor P1: nodes `internet, instance, role, bucket`; weights 1 + 1 + 1, so `rankWeight` 3, mean 1, ease 1; no vulnerability; certain. If the instance has exposure 1 and the bucket sensitivity 0.9: score = round(100 x 1 x 1 x 0.9) = 90. Asylum P2: weights 2+2+2+3+1+1 = 11 over 6 hops: mean 1.833, ease = 1 - 0.833/9 = 0.9074; impact 0.9; exposure 1: score = round(100 x 0.9074 x 0.9) = 82. (Tests check these two values.)

Why this shape: weight is difficulty (1 trivial, 10 hard); ease maps the average difficulty linearly to 0..1, so adding easy hops does not lower the score a lot, but hard hops do. Impact has a floor at the crown jewel threshold, because every jewel is by definition sensitive. Exposure is the entry node's attribute. A vulnerability moves ease halfway toward 1; a conditional path is discounted by 20%.

### Exposure derivations (`parsers/aws/exposure.ts`)

One pure function per source, called from the existing mapper/linker. Each returns `InboundRelationship[]` for the target resource (`fromInternet`) and findings:

| Function | Reads | Returns |
| --- | --- | --- |
| `sgWorldOpen(sg)` | `ingress` blocks / `aws_security_group_rule` / `aws_vpc_security_group_ingress_rule` | list of `{ ports, protocol, cidr }` |
| `s3PublicRoutes(bucket, acl, policy, block)` | `aws_s3_bucket_acl`, `aws_s3_bucket_policy`, `aws_s3_bucket_public_access_block`, bucket `acl` | `{ acl: boolean, policy: boolean }` plus findings |
| `apiRouteUnauthenticated(...)` | `aws_api_gateway_method.authorization`, `aws_apigatewayv2_route.authorization_type` | boolean |
| `lambdaUrlPublic(url)` | `authorization_type` | boolean |
| `rdsPublic(db)` | `publicly_accessible` | `true` / `false` / unknown |
| `snapshotPublic(...)` | `aws_ebs_snapshot_create_volume_permission` (group `all`), `aws_db_snapshot` shared with `all` | boolean |

The first task of the spec is an audit: some of these already exist (the three houses need security groups, load balancer, Lambda URL, API Gateway and OIDC). The audit lists what is present, and only the missing functions are written; existing ones are moved into `exposure.ts` only if that is a pure move with unchanged snapshots. `aws_s3_bucket_public_access_block` and snapshot resource types are added to `type-map.ts` if absent (snapshot nodes are type `data`, with sensitivity from the sensitivity rule of the source resource, default 0).

Unknown handling follows `iac-parsing.md`: Unknown attribute with a reference is a link; Unknown without a reference gives a conditional edge and the finding `unknown:<attribute>`.

### Write edges (`parsers/aws/action-classes.ts` + linker)

Write probe actions (concrete, matched through `allows()`; never list membership):

| Target subtype | Probe actions |
| --- | --- |
| `aws_s3_bucket` | `s3:PutObject` on `<bucket arn>/*` |
| `aws_dynamodb_table` | `dynamodb:PutItem` |
| `aws_secretsmanager_secret` | `secretsmanager:PutSecretValue` |

Linker: same code path as `read` (`allow` -> certain, `unknown` -> conditional, `deny` -> none), edge kind `write`, default weight 1. Action names are verified against the AWS Service Authorization Reference with the AWS docs MCP before use (task 3.1). Writes to `compute` (for example `lambda:UpdateFunctionCode`) are deliberately not derived here, because an identity -> compute edge adds new routes (compute -> its role) that would change the answer keys; a later spec can add it with its own key updates.

Effect on the houses: a policy with `s3:*` on `*` now yields `read` + `write` to the same bucket, collapsed into one step whose primary is `read`. Where a role has write permission to a non-jewel bucket with no outgoing edges, no path changes. If any answer key would change, task 4 stops and reports instead of editing `expected.json`.

### scan() wiring

After the build, `scan()` calls `analyzeAttackPaths(built.graph, built.crownJewelPins, parsed.data.options)` and spreads the three arrays into the result. `meta` gains `pathCount` only if the web app needs it (not now).

## Data Models

```mermaid
classDiagram
  class ScanResult { graph; entryPoints; crownJewels; attackPaths; meta }
  class AttackPath { id; jewel; entryPoint; nodes; edgeKinds; steps; totalWeight; rankWeight; confidence; risk }
  class PathStep { from; to; kind; technique; weight; confidence; evidence; logged; edges }
  class EdgeDetail { kind; technique; weight; confidence; evidence; logged }
  class Risk { exposure; exploitability; impact; score }
  ScanResult "1" o-- "*" AttackPath
  AttackPath "1" o-- "*" PathStep
  PathStep "1" o-- "*" EdgeDetail
  AttackPath --> Risk
```

## Error Handling

- Invalid `kPathsPerJewel` (0, negative, non-integer): rejected by the scan input schema (existing error path).
- A pin that is not in the graph is already rejected by the builder (`UNKNOWN_PIN`).
- A jewel with no path, or a graph without `internet` edges: empty `attackPaths`, no error.
- The analysis never throws on valid graphs. A malformed `SecurityGraph` (for example a missing node for an edge) is skipped by `collapseEdges`; `deserializeGraph` is where such input is rejected.

## Testing Strategy

Vitest + fast-check (`numRuns: 100` or more, seed printed).

### Snapshot tests (`test/analysis/houses-paths.test.ts`)
For every directory under `fixtures/haunted-houses/` (listed, not hard-coded): load `plan.json` through `terraformPlanSource`, `scan`, and compare `entryPoints` (node, edgeKind), `crownJewels`, and `attackPaths` (id, nodes, edgeKinds, totalWeight) to `expected.json` in order. Also assert: no path `conditional`, `rankWeight == totalWeight`, and every step has a non-empty `technique` and `evidence.statement`. `chokePoints` and `minimalFixSet` are ignored.

### Unit tests
- Exposure: one positive and one negative test per source in the table (plan fragment -> edge kind, target, evidence; public access block suppresses the S3 edges; Unknown -> conditional + finding).
- Write edges: `s3:*` on `*` gives `read` + `write`, `s3:GetObject` only gives `read`, `s3:PutObject` only gives `write`, conditional policy gives conditional `write`.
- Collapse: primary kind selection (`read` before `write` at equal weight; lower effective weight wins; certain parallel edge makes the step certain).
- Yen: hand-made graphs (diamond, ladder, cycle, parallel edges, ties), `k` larger than the number of paths, `k = 1`, unreachable target, source equals neighbour of target.
- Conditional ranking: a conditional shortcut (weight 1, effective 2) loses to a certain route of effective weight 3 only when the sum says so; the stored `weight` stays 1; the path is flagged conditional and still returned.
- Risk: the two worked examples above; vulnerability finding raises exploitability; conditional multiplies by 0.8; pinned jewel with sensitivity 0 uses the threshold as impact.
- Entry points/crown jewels: entry of type `identity`; `internet` never listed; pin of a `compute` node; reason `both`.
- Performance: synthetic 500-resource graph analyzed in under 1 second.
- Architecture test: `scoring/` and `analysis/` import nothing Node-only and nothing from `apps/*`; constants appear only in `scoring/constants.ts` (grep test for the literals `0.8`, `VULN_RAISE` definitions).

### Property tests (`test/properties/attack-paths.properties.test.ts`)
Generators extend `generators.ts`: random graphs of 2 to 12 nodes (always an `internet` node), random edges of all kinds including parallel ones, random weights in the valid range, random confidence, sensitivity values on both sides of the threshold, random pins, random vulnerability findings.

1. **Path validity** (`graph-model.md` property 3): starts at `internet`, ends in the jewel list, no repeats, every hop is an edge, step edges exist with the same kind, weight, confidence.
2. **Removal never creates a path** (property 2): `paths(G - e)` node sequences are a subset of `paths(G)`; `k` set to 1000.
3. **Determinism** (property 6): same graph twice, and a graph rebuilt from shuffled resources, give deep-equal output.
4. **Yen vs brute force** (property 7).
5. **Conditional flip** (property 9), **vulnerability** (property 8), **collapse** (property 10), **bounds** (property 11).
6. **Rank order**: output is sorted by `(rankWeight, nodes)`; ids are `P1..Pn` without gaps.

## Risks
- A new exposure derivation could add an `internet` edge in a house and change its answer key. Task 2 checks this after each derivation; the keys are the contract, so a difference is reported, not "fixed" by editing the key.
- `write` edges change parser snapshots and edge counts shown in the analyst view and fixture READMEs. Task 4 regenerates the parser snapshot and checks the README counts and the analyst-view Playwright expectations.
- Tied weights at the k cutoff can make the chosen set depend on tie-breaks (deterministic, documented).

## Revisions after implementation

- **Public snapshots cannot come from a Terraform plan** (the provider cannot set group `all`), and the Possessed Lab vulnerability was only a tag, never a finding, so the vulnerability raise would never have fired. The tasks found both; the parsers now emit `vuln:` findings from `scanner_finding` and `net:` port findings (`parsers/aws/exposure.ts`).
- **`npm run snapshots` did not exist.** It was a script name that silently did nothing. It is now `packages/engine/scripts/snapshots.ts` (run with `vite-node`); it rewrites only `entryPoints`, `crownJewels` and `attackPaths` of each `expected.json`, and `--check` proves a second run changes nothing.
- **The keys stayed the contract.** All three houses matched on the first run without editing a key.
- **New `write` edge in each of the Manor and the Asylum** appeared in the parser snapshot after the `write` derivation was added (iac-parsers task 15). Paths and scores did not change.
- **A property of mine was wrong.** "Marking an edge conditional never changes a path's stored weight" passed for a while, then failed on a later seed: with parallel edges, the flip changes which edge is primary. The property now checks what is true and the steering file says so.
- **The performance check** takes the best of three runs against the 3 second product budget (a 1 second limit flaked when the whole suite ran in parallel).
- **Decisions written into steering before code:** a `prod` tag is worth 0.5 (below the crown jewel threshold); admin-port findings raise exploitability once per finding type.
