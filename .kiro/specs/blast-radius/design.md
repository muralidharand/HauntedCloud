# Design Document

## Overview

This design adds blast radius, leak simulation, choke points and the minimal fix set to `packages/engine`, and the matching views to the analyst view. Vocabulary and definitions follow `graph-model.md`; collapse and path ids follow `risk-scoring.md`; fix costs follow the "Fix cost rubric" in `security-rules.md`; answer key rules follow `haunted-houses.md`. All analyses are pure functions of the `SecurityGraph` (and the current attack paths), so they run unchanged in Node and in the browser.

### Design decisions

- **One BFS.** `hopDistances` in `analysis/basics.ts` is generalized into an internal `bfsFrom(graph, start, maxHops)` that also records the predecessor (`via`) and whether `maxHops` cut the search. `hopDistances` and `blastRadius` both call it. Frontiers are processed in id order, so the first node to discover a node is its smallest-id predecessor and `via` is deterministic.
- **The Step is the unit.** Choke points and the fix set work on collapsed steps (`collapseEdges`, existing), keyed `from>to>primaryKind`. Closing a step removes all its parallel edges, so "closes" is exact.
- **Choke points count on the listed paths; the fix set cuts the whole graph.** `chokePoints` answers "which fix closes most of the paths I am shown" and uses `attackPaths` directly (no re-search per candidate). `minimalFixSet` answers "what is the cheapest way to leave no route at all" and runs max-flow on the whole graph. They can differ when `kPathsPerJewel` hides paths; the fix set is the safe answer.
- **Fix cost is a rule list that explains itself.** `fix-cost.ts` holds FC-1 to FC-15 as data (id, predicate, fix text, cost, reason). The result carries the rule id, fix text and reason. A test keeps the code and the `security-rules.md` table equal.
- **Exact min-cut with a deterministic tie-break.** Dinic max-flow on integer capacities. Capacity encodes cost first and step count second (`cost * M + 1`). The final tie-break (smallest sorted key list) is a greedy over the few saturated steps, each tested with one extra max-flow (see Min-cut).
- **Two new facts on the graph, nothing else changes.** The rubric needs `iam:admin-equivalent` (identity) and `net:service-port-open` (exposed node). Both are plain findings added by the linker; they change no edge, weight or path (documented in `risk-scoring.md` and `security-rules.md`).
- **The UI only maps.** Reached sets, hop numbers, counts, sums, choke point labels and fix text all come from engine results. The UI turns them into styles and text.

### Decisions on the three points left open by the requirements
1. **Admin-equivalent** and **ports**: findings `iam:admin-equivalent` and `net:service-port-open` (below). Parser impact: node findings in parser snapshots only; `expected.json` is unaffected.
2. **Tie-break algorithm**: capacity scaling plus greedy forcing over saturated steps (below).
3. **Hop ring**: styles only. The concentric layout stays centred on `internet`; the highlight is an underlay plus a label suffix.

### Decisions beyond the requirements (flag if you disagree)
- The blast radius highlight is shown while the **Blast radius tab** is open and a node is selected (selecting a node keeps the tab when it is already "blast"; today `select` resets to "details"). The Details tab is unchanged. A node click therefore shows its blast radius after one tab press, or immediately when the tab is already open.
- Each choke entry carries `edgeIds` (the `edgeKey` of every edge of the step) so the UI can mark Cytoscape edges by id without matching node pairs itself.
- `isLeakSubject(graph, nodeId)` is exported so the UI does not duplicate the Requirement 2.2 rule.

## Architecture

```mermaid
flowchart LR
  G[SecurityGraph] --> BFS[bfsFrom: distances, via, truncated]
  BFS --> BR[blastRadius]
  BR --> LS[leakSimulation]
  AP[attackPaths] --> CP[chokePoints]
  G --> COL[collapseEdges]
  COL --> CP
  COL --> FC[fix-cost: FC-1..FC-15]
  FC --> CP
  FC --> MC[min-cut: Dinic + tie-break]
  COL --> MC
  MC --> MFS[minimalFixSet]
  CP --> SCAN[scan result]
  MFS --> SCAN
  SCAN --> UI[analyst view: choke edges, blast panel]
  BR --> UI
  LS --> UI
```

### Package layout (per `structure.md`)

```
packages/engine/src/
├── analysis/
│   ├── basics.ts          # existing; hopDistances now wraps bfsFrom (+ optional maxHops)
│   ├── blast-radius.ts    # blastRadius, leakSimulation, isLeakSubject
│   ├── fix-cost.ts        # FIX_RULES (FC-1..FC-15), estimateFixCost, stepFixCost, makeFixCostContext
│   ├── choke-points.ts    # chokePoints
│   ├── min-cut.ts         # Dinic max-flow, minimalFixSet
│   └── fix-types.ts       # zod schemas and types of the new results
├── scan.ts                # + chokePoints, minimalFixSet in the result
└── parsers/aws/
    ├── facts.ts           # + FACTS.IAM_ADMIN_EQUIVALENT, NET_SERVICE_PORT_OPEN
    ├── exposure.ts        # portFindings adds net:service-port-open
    └── linker.ts          # adds iam:admin-equivalent to admin identities
```

`structure.md` lists `analysis/choke-points.ts` and `analysis/blast-radius.ts`; `fix-cost.ts`, `min-cut.ts` and `fix-types.ts` are helper modules under `analysis/`.

## Components and Interfaces

### Parser facts (prerequisite)

- `facts.ts`: `FACTS.IAM_ADMIN_EQUIVALENT = 'iam:admin-equivalent'` and `export const NET_SERVICE_PORT_OPEN = 'net:service-port-open'`.
- `exposure.ts`, `portFindings(rules)`: in the existing loop, for a tcp/udp rule that is not all-ports and has both ports known, add `NET_SERVICE_PORT_OPEN` when the number of ports in `[fromPort, toPort]` is greater than the number of `ADMIN_PORTS` inside that range (so `22-22` and `3306-3306` do not, `80-80` and `20-3400` do). All-ports rules still get only `net:all-ports-open`. Other protocols (icmp) add nothing.
- `linker.ts`, identity permissions loop (where `set = policiesOf.get(address)`): after the loop's early `continue` for empty sets, `strongest(['*', 'iam:*'].map((action) => explain(set, action, '*')))`; when the result exists and `confidenceOf(best) === 'certain'`, `addFinding(address, FACTS.IAM_ADMIN_EQUIVALENT)`. This reuses the `allows()` path (pattern matching, never list membership). A conditional verdict does not set the finding (accuracy over volume).
- Limitation (documented in `security-rules.md`): AWS managed policies named only by ARN are not expanded, so `AdministratorAccess` attachments are not detected. Task 1 checks whether attachments of plan-declared policies already feed `policiesOf`; no ARN special case is added.
- Snapshot impact: the parser snapshots gain `iam:admin-equivalent` on the Asylum admin role (and any other `Action:*` role), and `net:service-port-open` on exposed nodes with a service port (Manor instance, Possessed Lab load balancer and others). The diff must contain only these findings. The attack-path answer keys, risk scores (they read only admin-port, all-ports and vulnerability findings) and `expected.json` are unaffected.

### basics.ts: shared BFS

```ts
export interface Reach {
  /** start = 0; unreachable nodes are absent. */
  distances: ReadonlyMap<string, number>;
  /** Predecessor on a fewest-edge route (smallest id among tied predecessors); absent for the start. */
  via: ReadonlyMap<string, string>;
  /** True when maxHops stopped the search while an unvisited successor remained. */
  truncated: boolean;
}
export function bfsFrom(graph: SecurityGraph, start: string, maxHops?: number): Reach;
export function hopDistances(graph: SecurityGraph, from?: string): ReadonlyMap<string, number>; // = bfsFrom(...).distances
```

Same edge set as today (all kinds, certain and conditional; edges with an endpoint outside the node set are ignored). Each frontier is sorted by id before it is expanded. A start that is not a node gives empty maps.

### fix-types.ts (zod, strict)

```ts
BlastNodeSchema      = { node, type, hops: int>=1, sensitivity, via }
BlastRadiusSchema    = { start, nodes: BlastNode[], totalSensitivity, crownJewels: string[], maxHops: int|null, truncated: boolean }
LeakSimulationSchema = BlastRadiusSchema + { subject: { id, type }, reachableFromInternet: boolean, internetHops: int|null, onAttackPaths: string[] }

FixChoiceFields      = { fixCost: int 1..5, rule: /^FC-\d+$/, fix: string, reason: string }
ChokeStepSchema      = { from, to, kind, kinds: EdgeKind[], edgeIds: string[], closesPaths: string[], closes: int, of: int,
                         label: string, evidence: Evidence } + FixChoiceFields
ChokeNodeSchema      = { node, type, closesPaths, closes, of, label } + FixChoiceFields
ChokePointsSchema    = { edges: ChokeStep[], nodes: ChokeNode[], totalPaths: int }
MinimalFixSetSchema  = { steps: ChokeStep[], cost: int, flow: int }
```

`AnalysisResultSchema` (analysis/types.ts) is extended with `chokePoints` (default `{ edges: [], nodes: [], totalPaths: 0 }`) and `minimalFixSet` (default `{ steps: [], cost: 0, flow: 0 }`). `types.ts` imports the new schemas from `fix-types.ts`; `fix-types.ts` imports only `graph/model` (no cycle). Blast radius results are on demand and are not part of `ScanResult`.

### blast-radius.ts

```ts
export interface BlastRadiusOptions { maxHops?: number }

export function blastRadius(graph: SecurityGraph, nodeId: string, options?: BlastRadiusOptions): BlastRadius;
export function isLeakSubject(graph: SecurityGraph, nodeId: string): boolean;
export function leakSimulation(graph: SecurityGraph, subjectId: string, attackPaths?: readonly AttackPath[], options?: BlastRadiusOptions): LeakSimulation;
```

- Validation: `maxHops` must be an integer >= 1 when given, else `GraphBuildError('INVALID_RESOURCE', ...)`. An unknown `nodeId` throws the same error naming the id.
- `blastRadius`: `reach = bfsFrom(graph, nodeId, maxHops)`; for each reached id except the start, `{ node, type, hops, sensitivity, via }`; sorted by `(hops, id)`. `totalSensitivity` = sum of `sensitivity` (rounded to 4 decimals like the risk factors, so float noise cannot change a comparison). `crownJewels` = `listCrownJewels(graph, pins)` intersected with the reached ids (`pins` come from `options.pins`, default none; `scan`-aware callers pass `result.crownJewelPins`). A start inside a cycle is never listed (the BFS marks it first).
- `isLeakSubject`: node exists and (`type` is `identity` or `secret`, or it has an outgoing `credential` edge).
- `leakSimulation`: throws `INVALID_RESOURCE` naming the id and its type when `isLeakSubject` is false; otherwise `blastRadius` plus `subject`, `internetHops` (`hopDistances(graph, internet).get(subject) ?? null`), `reachableFromInternet` (`internetHops !== null`) and `onAttackPaths` (`attackPaths.filter((p) => p.nodes.includes(subject)).map((p) => p.id)`, already in path order).
- Options therefore also carry `pins?: readonly string[]`.

### fix-cost.ts

```ts
export interface FixRule {
  id: `FC-${number}`;
  matches: (edge: Edge, ctx: FixCostContext) => boolean;
  fix: string;      // the Terraform-level change, plain text
  cost: 1 | 2 | 3 | 4 | 5;
  reason: string;
}
export const FIX_RULES: readonly FixRule[];            // FC-1 .. FC-15, in table order; FC-15 matches everything
export interface FixCostContext { node(id: string): Node | undefined }
export function makeFixCostContext(graph: SecurityGraph): FixCostContext;
export interface FixChoice { cost: number; rule: string; fix: string; reason: string }
export function estimateFixCost(edge: Edge, graph: SecurityGraph | FixCostContext): FixChoice;
export function stepFixCost(edges: readonly Edge[], ctx: FixCostContext): FixChoice;  // max cost; ties: lowest rule id (code-unit)
```

Predicates (exactly the rubric; `from`, `to` are the nodes of the edge):
- FC-1 `kind = runs-as`; FC-2 `kind = credential`.
- FC-3 `kind = assume` and `from = internet`; FC-4 `kind = assume`.
- FC-5 `kind` in `read|write|escalate|invoke` and `from.type = identity` and `from.findings` contains `iam:admin-equivalent`.
- FC-6 `kind = pass-role`.
- FC-7 `kind` in `read|write|escalate` and `from.type = identity`.
- FC-8 `kind = invoke` and `from.type` in `identity|ai`.
- FC-9 `from.type = entry` and `to.type` in `compute|ai`.
- FC-10 `kind = network`, `from = internet`, `to` has a `net:admin-port-open:*` or `net:all-ports-open` finding and no `net:service-port-open`.
- FC-11 `kind = network`, `from = internet`, `to` has `net:service-port-open`.
- FC-12 `kind = read` and `from = internet`.
- FC-13 `kind` in `invoke|prompt` and `from = internet`.
- FC-14 `kind = network` and `from != internet`.
- FC-15 default.

Rule order is the table order, so the first match wins. The finding ids come from `parsers/aws/facts.ts`, but the engine's `analysis` code must not import `parsers`; the three finding ids used here are therefore re-exported from a neutral module `graph/findings.ts` (new, plain constants) that `facts.ts` also imports. This keeps one definition and the dependency direction `parsers -> graph`, `analysis -> graph`.

Code-versus-document sync test: it parses the table rows `| FC-n | ... | cost |` from `security-rules.md` (read in the test with `fs`, test code only) and compares ids and costs with `FIX_RULES`.

Checked by hand against the 14 recorded edges: FC-11 (manor instance, ports 22/80, and lb port 80), FC-9 (url to function, lb to ecs), FC-13 (internet to url), FC-3 (internet to ci_deploy), FC-4 (ci_deploy to deploy), FC-5 (Asylum admin to secret), FC-6 (pass-role), FC-7 (manor web role, `agent_tools`), FC-1 (all runs-as). All equal the recorded `fixCost`; no key change.

### choke-points.ts

```ts
export interface ChokePointOptions { topN?: number; topEdges?: number; topNodes?: number; minCloses?: number }
export function chokePoints(graph: SecurityGraph, attackPaths: readonly AttackPath[], options?: ChokePointOptions): ChokePoints;
```

1. `ctx = makeFixCostContext(graph)`, `collapsed = collapseEdges(graph)`.
2. Walk every path; for each step `i` (`nodes[i] -> nodes[i+1]`): key `from>to>step.kind` (the path step already holds the primary kind); `stepSet.get(key).add(path.id)`; for every interior node (`nodes[1..n-2]`, so neither `internet` nor the jewel) `nodeSet.get(node).add(path.id)`. Interior nodes only gives "`internet` and the path's own jewel are never candidates". A jewel that is interior to a longer path can be a node candidate for that path.
3. Step entry: `fixCost` from `stepFixCost(collapsed.step(from, to).edges, ctx)`; `kinds` = the step's edge kinds; `edgeIds` = `edgeKey` of each; `evidence` = primary edge evidence; `closesPaths` sorted in path order (`P1, P2, ...` numeric order); `label = "closes X of Y paths"`.
4. Node entry: `fixCost` = the highest `stepFixCost` among the node's incident steps that appear on the node's closed paths; `rule`, `fix`, `reason` of that step.
5. Sort edges by `(-closes, fixCost, key)`; nodes by `(-closes, fixCost, node id)`; both with `compareStrings`. Apply `minCloses` (default 1), then `topEdges ?? topN` and `topNodes ?? topN` (default 5; `Infinity` allowed).
6. `totalPaths = attackPaths.length`. No paths gives empty lists.

### min-cut.ts

```ts
export interface MinimalFixSetOptions { pins?: readonly string[] }
export function minimalFixSet(graph: SecurityGraph, options?: MinimalFixSetOptions): MinimalFixSet;
```

Network: nodes of `collapseEdges(graph)` plus a sink `T`. For every step an arc with capacity `cap'(step) = cost * M + 1`, where `cost = stepFixCost(step.edges).cost` and `M = stepCount + 1`. For every crown jewel (`listCrownJewels(graph, pins)`) an arc `jewel -> T` with capacity `INF` (greater than the sum of all capacities). Source `internet`. Arrays-based Dinic (BFS levels, DFS with current-arc pointers); integer capacities, so the flow and the cut are exact.

Why `cost * M + 1`: any set of `k` steps with total cost `C` has capacity `C * M + k`, and `k < M`. Minimizing capacity therefore minimizes `C` first and `k` second. `cost = floor(cap / M)`, `count = cap mod M`.

Tie-break (lexicographically smallest sorted key list among the min-cost, fewest-steps cuts):
1. Run Dinic once. `value = C* ` (scaled). If the value is 0, return the empty set.
2. Candidates = steps whose arc is saturated in that max flow and that lie on some `internet -> jewel` route (any minimum cut uses only saturated arcs). In practice this is a handful of steps.
3. Walk the candidates in `from>to>kind` order with `F` (forced into the cut) and `B` (forced out, capacity `INF`). For candidate `s`: build the network with every step of `F` and `s` removed (capacity 0), the steps of `B` at `INF`; `value(s) = cap'(F) + cap'(s) + maxflow(that network)`. If `value(s) == C*`, add `s` to `F`, else add `s` to `B`. Stop early when `|F| = count`.
4. The result is `F`. A final BFS on the graph without `F` must reach no jewel (internal assertion that throws an `Error` naming a bug, never silently wrong).

This is the standard greedy for the lexicographically smallest optimum: a candidate `s` is in the best cut exactly when some optimal cut contains `s` together with the decisions already made, and the sorted list compare prefers the smallest key at the first difference. Cost: one Dinic plus at most `K` more, `K` = number of saturated candidates.

Result: `steps` (sorted by key; same entry shape as `ChokeStep`; `closesPaths` and `of` need the current attack paths, which this function does not receive, so `scan()` fills them: see below), `cost` = sum of step costs, `flow` = `floor(C* / M)`. The invariant `flow == cost` is asserted in tests.

`minimalFixSet` itself returns the entries with `closesPaths: []`, `closes: 0`, `of: 0`, and `scan()` calls `annotateFixSet(minimal, attackPaths)` (a small pure function in `choke-points.ts`) to fill `closesPaths`, `closes`, `of` and `label` from the listed paths. This keeps the min-cut independent of the k-limit.

### scan.ts

After `analyzeAttackPaths`:

```ts
const total = analysis.attackPaths.length;
const chokePointsResult = chokePoints(graph, analysis.attackPaths, {
  topEdges: Infinity, topNodes: 5, minCloses: Math.max(1, Math.min(2, total)),
});
const fixSet = annotateFixSet(minimalFixSet(graph, { pins: built.crownJewelPins }), analysis.attackPaths);
```

Blast radius is never computed inside `scan()`. `analyzeAttackPaths` and its signature stay unchanged.

### index.ts additions

`blastRadius`, `leakSimulation`, `isLeakSubject`, `chokePoints`, `minimalFixSet`, `annotateFixSet`, `estimateFixCost`, `stepFixCost`, `makeFixCostContext`, `FIX_RULES`, `bfsFrom`, and the schemas and types of `fix-types.ts`.

### Analyst view (`apps/web/src/analyst/`)

- `tokens.ts`: add `blast` (`#F87171`) and `choke-point` (`#FB923C`) to `colors`, and `BLAST_OPACITY = { 1: 0.75, 2: 0.5, 3: 0.3 }`. `tailwindColors()` picks them up. The tokens test compares them with the `game-design.md` table; the contrast test (>= 3:1 for graphical objects on `background`, 4.5:1 for text) is extended to the two tokens.
- `load.ts` (`ScanSession`): add `chokeByEdgeId: ReadonlyMap<string, ChokeStep>` built by indexing the engine's `chokePoints.edges` by each `edgeIds` entry (a lookup table, no analysis), and `fixSetEdgeIds: ReadonlySet<string>` from `minimalFixSet.steps[].edgeIds`.
- `graph-elements.ts`: edge `data.choke = session.chokeByEdgeId.has(id)`, `data.fixSet = session.fixSetEdgeIds.has(id)`.
- `graph-style.ts`: `edge[?choke]` gets `width: 4`, `line-color` and `target-arrow-color` = `choke-point` (placed before the hover and selected rules so those still win); `node.blast-1`, `.blast-2`, `.blast-3` get an `underlay-color` `blast` with `underlay-opacity` from `BLAST_OPACITY`, `underlay-padding` 9, and `label: data(blastLabel)`. The selected node keeps the existing accent underlay.
- `GraphView.tsx`: new optional prop `blast: BlastRadius | null`. An effect clears classes `blast-1/2/3` and `blastLabel`, then for each `blast.nodes` entry adds class `blast-${min(hops, 3)}` and sets `blastLabel = "<name> (hop N)"`. It only reads the engine result. The e2e hook gains `classCount(className)`, `edgeStyle(edgeId) -> { width, lineColor }` and `edgeIds(filter: 'choke')` (same build-time `NEXT_PUBLIC_E2E` guard as today).
- `state.ts`: `select` keeps `tab` when it is `'blast'` (otherwise `'details'` as today). `AnalystApp` derives `blast` from the selection and the active tab: when `tab === 'blast'` and the selection is a node, `isLeakSubject ? leakSimulation(...) : blastRadius(...)` with `session.result.graph`, `session.result.attackPaths` and `pins = session.result.crownJewelPins`; the same result feeds the graph and the panel (computed once in a `useMemo`).
- `BlastRadiusPanel.tsx`: props `{ session, selection, result }` (`result: BlastRadius | LeakSimulation | null`). Shows: title ("Blast radius" or "If this credential leaks"), reached count, crown jewels reached (count and names), total sensitivity, `truncated` note when set, the reached nodes grouped by hop as text lists (selectable rows reuse the node list pattern), and for a leak subject `reachableFromInternet` / `internetHops` and the attack path ids. With no node selected it shows the existing hint text. The "Attack paths" placeholder is untouched.
- `EdgeDetails.tsx`: when the edge is in `chokeByEdgeId`, a "Choke point" block with `label`, fix cost, rule id, `fix` and `reason`, all as text; and "In the minimal fix set" when `fixSetEdgeIds` has it.
- `Legend.tsx`: entries for "Choke point edge" (thick line, `choke-point`) and "Blast radius, hop 1 / 2 / 3 or more" (underlay opacities).
- A static test greps `src/analyst` for traversal code (`while`/queue patterns over edges, `successors`, `bfs`) and for Halloween names, as the existing wording test does.

## Data Models

All result shapes are in "fix-types.ts" above. Node ids and edge keys are the engine's (`edgeKey` for edge ids). `expected.json` is read by tests only; its shape is the existing schema (the description text of `minimalFixSet` was updated with the requirements).

## Error Handling

- Invalid `maxHops`, unknown node id, invalid leak subject: `GraphBuildError('INVALID_RESOURCE', message)`; the UI never triggers them (it only calls with a selected node, and checks `isLeakSubject`).
- No paths, no jewels, nothing reachable: empty results, never an error.
- Internal consistency failures (cut does not cut, `flow != cost`) throw a plain `Error` with a message naming the invariant; tests cover that they never occur.
- Plan-derived strings (names, evidence) stay plain text in the UI.

## Testing Strategy

Engine (`packages/engine/test/`):
- `analysis/blast-radius.test.ts`: unit cases (line graph, cycle back to start, `maxHops` truncation, parallel edges, unknown node error, invalid `maxHops`, `leakSimulation` subject rules and the three added fields) and a house case (Asylum: the admin role's radius contains the secret and the database).
- `analysis/fix-cost.test.ts`: one case per rule FC-1..FC-15 (positive and a near-miss), step max, tie on rule id; the 14 recorded edges equal their `fixCost`; the sync test with the `security-rules.md` table.
- `analysis/choke-points.test.ts`: ranking and tie-breaks, interior-node rule, `topN`/`topEdges`/`minCloses`, empty input.
- `analysis/min-cut.test.ts`: unit graphs (one chain, two disjoint families, a diamond with a cheap and an expensive cut, equal cost with different counts, equal cost and count with a key tie), jewel that is an entry point, jewel reachable only through another jewel, unreachable jewel.
- `analysis/houses-fixes.test.ts`: for each house directory, scan `plan.json` and compare `chokePoints.edges` (`from`, `to`, `kind`, `closesPaths`, `fixCost`) and `minimalFixSet.steps` (`from`, `to`, `kind`, `fixCost`) with `expected.json`, in order; Manor lists 3 edges, Asylum 5; BFS after removing the set reaches no jewel; readable diffs.
- `properties/blast-radius.properties.test.ts` (fast-check, `NUM_RUNS` 200, seed printed), each named after its property:
  - graph-model 1: adding an edge never shrinks a radius (previous nodes still reached, hops not larger, sum not smaller);
  - graph-model 5: direct successors are in the radius with hops 1;
  - spec: top choke point removal never increases paths and removes exactly `closes` (analysis re-run with `K_ALL`);
  - spec: `closes` from the path list equals paths lost after removing the step or the node;
  - spec: `maxHops` monotone and equal to unlimited at node count; radius hops equal brute-force distances;
  - spec: fix set reachability (BFS on the full graph finds no jewel) and `flow == cost`;
  - spec: fix set optimality on graphs with at most 12 steps: cost equals the brute-force minimum over all step subsets, the tie-break equals the brute-force choice (fewest steps, then smallest sorted keys), no other cut is cheaper; minimality (dropping any step reopens a route);
  - spec: determinism under shuffled input (`reordered` helper) for all four functions; `leakSimulation` radius equals `blastRadius`.
- `test/properties/analysis-generators.ts` gains `arbFixCase` (a smaller graph, at most 12 distinct node pairs, with findings from a pool including `iam:admin-equivalent` and `net:service-port-open`) and a brute-force cut helper. Generators already cover cycles, parallel edges, conditional edges and pinned jewels.
- Performance: the existing 500-node generated graph runs `scan()` with choke points and the fix set inside 3 s (best of 3, as the attack-paths test) and one `blastRadius` call inside 100 ms.
- Parser tests: unit cases for `net:service-port-open` (22-22 no, 80-80 yes, 20-3400 yes, `-1` no, icmp no) and for `iam:admin-equivalent` (`Action: *` on `*` yes; `iam:*` yes; conditional no; `s3:*` no); parser snapshots regenerated once, diff = findings only.
- `npm run snapshots` (`scripts/house-answers.ts`, `scripts/snapshots.ts`) also rewrites `chokePoints` and `minimalFixSet` (keeping `fix` text); `--check` reports differences; never CI.
- Fixture consistency test (`haunted-houses` spec): `minimalFixSet` check changed to "closes all listed paths, minimum total cost, then fewest, then sorted keys" (brute force over the edges of the listed paths); its property test changes with it.

Web (`apps/web`):
- Unit: tokens equal the steering table and meet contrast; `buildElements` marks choke edges from the session map; `state.test.ts` covers "select keeps the blast tab"; component tests for `BlastRadiusPanel` (counts and lists equal the engine result passed in; a name like `<img onerror=...>` renders as text; leak subject block), `EdgeDetails` choke block, and the no-traversal / no-Halloween grep.
- Playwright (`e2e/blast-radius.spec.ts`, existing e2e server and `__hcTest` hook): load the Asylum, select an identity node on the canvas, open the Blast radius tab; compute the expected numbers in the test with the engine (`blastRadius` through `@hauntedcloud/engine`); assert panel reached count and crown jewel count equal them; `classCount('blast-1') + 'blast-2' + 'blast-3'` equals the reached count; choke edge ids from the hook equal the engine's `edgeIds`, their `edgeStyle` width is 4 and colour is the `choke-point` token while a non-choke edge is not; selecting a choke edge shows "closes X of Y paths" with the engine's numbers; clearing the selection leaves 0 blast classes. Also run on the Possessed Lab (several families, a fix set of 3).

## Risks and notes

- The answer keys are the contract. If any of the 3 snapshot comparisons fails, the failure is reported with the house and edge; I do not edit the key, I propose a change to you. The Possessed Lab is the one to watch: `lb -> ecs` and `internet -> lb` tie at cost 3 and the tie-break picks the `entry:` key, as the key records.
- The added findings change parser snapshots (findings only). The `scan()` ordering of nodes and edges is unchanged.
- `kPathsPerJewel` limits `chokePoints` (it only knows listed paths); `minimalFixSet` does not. The UI shows both and the docs say so.
- Max-flow on 500 nodes and a few thousand steps is well inside the budget (Dinic on unit-ish integer capacities); the greedy tie-break adds at most `K` more runs on small candidate sets. If the 500-node test shows otherwise, the fallback is to cap candidates by an early `|F| = count` exit, which is already in the design.

## Revisions after implementation

- **Minimal fix set is a minimum-cost cut over the whole graph**, not over the listed top-k paths. The first requirements computed it from the listed paths, which could declare a cloud safe while longer paths remained. This was the user's correction at the requirements review. The property test checks reachability by BFS on the full graph and compares with a brute force over all subsets on small graphs.
- **Required access.** On the first run the Possessed Lab cut differed from its key (a cheaper cut existed that narrowed the ECS task role's reads). The key was kept and the reads are declared `requiredAccess`; the fix set never cuts them. When no cut avoids required access, the result is flagged `removesRequiredAccess`.
- **Managed policies pulled into the core path** (iac-parsers task 18.2): a role with `AdministratorAccess` attached by ARN had no permissions in the graph. The admin probe is `iam:*`, not `*`.
- **Test timeout.** The engine vitest timeout is 30 s, because the parallel full run exceeded the 5 s default in two tests that take 1 to 3 s alone.
- **Mutation check redone.** One mutation looked like it passed because tool calls ran out of order; it was repeated one step at a time and failed as expected.
- **Deployment** was prepared (`docs/DEPLOY.md`, a clean copy builds) but not performed in this spec.
