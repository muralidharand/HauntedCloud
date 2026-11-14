# Requirements Document

## Introduction
The `blast-radius` feature adds two analyses to `packages/engine`, built on the attack paths of the `attack-paths` spec, and shows them in the analyst view:
1. **Blast radius**: everything an attacker can reach after compromising one node, with hop distance, summed sensitivity and the crown jewels among them. A convenience API, `leakSimulation`, answers "what if this key leaks?" for an identity or credential node.
2. **Choke points**: the edges and nodes whose removal closes the most current attack paths, ranked, with the cheapest fix winning ties, plus the `minimalFixSet`: the cheapest set of edges that cuts EVERY route from `internet` to any crown jewel, not only the listed top-k paths.

Scope: `blastRadius`, `leakSimulation`, `chokePoints`, `minimalFixSet` (minimum-cost cut by max-flow), the fix cost estimate they use, result schemas and `scan()` fields, snapshot and property tests, and one small analyst-view task (blast radius on node click, choke point edges in a distinct colour, Playwright check).

Non-goals: toxic combinations, detection coverage and stealth score, proposing or applying Terraform patches (the remediation spec), honeytoken suggestions, Bedrock narration, the attack paths panel of the analyst view, the maze game, any network or cloud write.

Constraints: follow `.kiro/steering/graph-model.md` (vocabulary, `hopDistances`, blast radius, choke point, leak simulation and minimal fix set definitions), `.kiro/steering/risk-scoring.md` (parallel edge collapse, path ids), `.kiro/steering/haunted-houses.md` and `fixtures/haunted-houses/expected.schema.json` (answer key rules), `.kiro/steering/security-rules.md` (shared fix cost scale and the "Fix cost rubric" with rules FC-1 to FC-15), `.kiro/steering/tech.md` (engine runs in browser and Node, no Node-only APIs, a 500-resource plan scans in under 3 seconds) and `.kiro/steering/safety.md` (read-only; nothing is applied).

## Glossary
- **Attacker Edge**: any edge of the graph, of any kind and any confidence (certain or conditional). Same set as `hopDistances`.
- **Step**: all parallel edges between one ordered node pair (`risk-scoring.md`). It is the unit of choke points and of the fix set.
- **Blast Radius**: nodes reachable from a start node over Attacker Edges, excluding the start node.
- **Total Sensitivity**: sum of `sensitivity` over the reached nodes (not capped at 1).
- **Leak Subject**: a node passed to `leakSimulation`.
- **Fix Cost**: integer 1 to 5 (`security-rules.md`). A Step costs the max of its edges' costs.
- **Closes**: a candidate closes an attack path when removing it makes that path impossible (Requirement 4).
- **Current Attack Paths**: the `attackPaths` of the same analysis (`kPathsPerJewel` per jewel, default 5). Y in "closes X of Y paths".
- **Cut**: a set of Steps whose removal leaves no route from `internet` to any crown jewel in the whole graph.
- **Minimal Fix Set**: the minimum-cost Cut (`haunted-houses.md`).

## Requirements

### Requirement 1: Blast radius
**User Story:** As a security engineer, I want to know everything an attacker reaches after compromising one resource, so that I can judge how bad a single compromise is.

#### Acceptance Criteria
1. THE engine SHALL export `blastRadius(graph, nodeId, options?)` returning the Blast Radius of `nodeId`, computed by breadth-first search over Attacker Edges in edge direction. The BFS SHALL be the one in `hopDistances` (`analysis/basics.ts`), extended with an optional `maxHops`; there SHALL be no second BFS implementation.
2. `options.maxHops` SHALL be an integer >= 1 (default: unlimited). WHEN set, ONLY nodes with hop distance <= `maxHops` SHALL be reached. An invalid value SHALL throw an `INVALID_RESOURCE`-style error like other invalid analysis input.
3. THE result SHALL have `start`, `nodes`, `totalSensitivity`, `crownJewels`, `maxHops` (the option used, or null) and `truncated` (true when `maxHops` stopped the search while more nodes were reachable).
4. EACH entry of `nodes` SHALL have `node` (id), `type`, `hops` (>= 1), `sensitivity` and `via` (the predecessor on a fewest-edge route; when several predecessors tie, the smallest id in code-unit order). `nodes` SHALL be sorted by `hops` ascending, then id in code-unit order.
5. `crownJewels` SHALL be the subset of reached node ids that are crown jewels (`listCrownJewels`, including pins), sorted by id. The threshold SHALL NOT be written as a literal.
6. THE start node SHALL NOT appear in `nodes` and SHALL NOT count toward `totalSensitivity`, even when a cycle leads back to it. A node with no outgoing edges SHALL give an empty radius, not an error.
7. WHEN `nodeId` is not a node of the graph, THE function SHALL throw an error naming the id. It SHALL accept any node type, including `internet`.
8. THE analysis SHALL NOT mutate the graph, SHALL be deterministic (same input, same output including order) and SHALL NOT use Node-only APIs.

### Requirement 2: "What if this key leaks?"
**User Story:** As a cloud engineer, I want one call that shows the damage if a role, user or key leaks, so that I can decide how much to protect it.

#### Acceptance Criteria
1. THE engine SHALL export `leakSimulation(graph, subjectId, attackPaths?, options?)`, which calls `blastRadius` for the Leak Subject and adds context. It SHALL accept `maxHops` like `blastRadius`.
2. A Leak Subject SHALL be a node of type `identity`, a node of type `secret`, or any node with at least one outgoing `credential` edge. ANY OTHER node SHALL give an error naming the id and its type, so a typo for a data store is not silently accepted.
3. THE result SHALL be the `blastRadius` result plus `subject` (id, type), `reachableFromInternet` (true when `hopDistances` from `internet` reaches the subject), `internetHops` (that distance, or null) and `onAttackPaths` (ids of Current Attack Paths that contain the subject, in path order; empty when `attackPaths` is not given).
4. THE radius numbers SHALL be exactly those of `blastRadius` for the same node and options; `leakSimulation` adds no analysis of its own.

### Requirement 3: Fix cost estimate
**User Story:** As a user, I want cheap fixes to rank first, and I want to see why a fix has its cost.

#### Acceptance Criteria
1. THE engine SHALL export `estimateFixCost(edge, graph)` returning `{ cost, rule }`, with `cost` an integer 1 to 5 and `rule` the id (`FC-1` to `FC-15`) of the first matching rule of the "Fix cost rubric" in `security-rules.md`. THE rule list SHALL live only in `analysis/fix-cost.ts`.
2. EACH rule in code SHALL carry the fix it describes and the reason for its level (as in the rubric table), and these SHALL be returned with the result so the UI and the narrator can show them. No rule SHALL exist only to match one answer key.
3. THE cost of a Step SHALL be the maximum cost of its edges (`stepFixCost`), with the rule of the edge that set the maximum (ties: the lowest rule id in code-unit order).
4. THE estimate SHALL be deterministic and depend only on the edge, the node types and findings, and the graph; never on a model or the network.
5. A test SHALL keep `security-rules.md` and the code in sync: it parses the rubric table (rule ids, costs) and compares it with the code's rule list, and fails when either changes alone.
6. FOR the 13 edges recorded in the `chokePoints` of the three haunted houses and the 3 of the `minimalFixSet` (`agent_tools` read included), THE estimate SHALL equal the recorded `fixCost`. A hand check of the rubric against all of them found no disagreement; IF the code and a key ever disagree, THEN the test SHALL report it and the key SHALL be proposed for change to the user, never fixed by adding a rule or by editing the key silently.
7. THE rubric needs two facts the graph must carry as data: whether an identity is admin-equivalent, and the ports of the world-open rules that feed an `internet -> X` `network` edge. THE design SHALL state where each comes from (finding ids, evidence fields) and whether the IAM parser or exposure code must change; any such change SHALL be listed as a task with its snapshot impact.

### Requirement 4: What "closes" means
**User Story:** As a maintainer, I want a precise definition of "closes", so that "closes X of Y paths" is true and testable.

#### Acceptance Criteria
1. Y SHALL be the number of Current Attack Paths; X the number of those paths closed by the candidate.
2. A candidate EDGE SHALL be a Step, keyed `from>to>primaryKind` (the primary edge by the collapse rule) and listing all its edge kinds. A path is closed by a Step when the path passes through that node pair, because closing the Step removes every parallel edge.
3. A candidate NODE SHALL close a path when it is on the path's `nodes`. `internet` SHALL NEVER be a candidate. A path's own jewel SHALL NOT be a candidate (removing the jewel is not a fix).
4. THE counting SHALL use the Current Attack Paths directly, not a re-run of the search per candidate; a test SHALL prove that the two agree (Requirement 7).

### Requirement 5: Choke point ranking
**User Story:** As a user, I want the single fix that closes the most paths, with the cheapest option first.

#### Acceptance Criteria
1. THE engine SHALL export `chokePoints(graph, attackPaths, options?)` returning `{ edges, nodes, totalPaths }`: two separate ranked lists and Y.
2. Candidates SHALL be only Steps used by at least one Current Attack Path (and the nodes on such paths).
3. THE edge list SHALL be sorted by `closesPaths.length` descending, then `fixCost` ascending, then `from>to>kind` in code-unit order (`haunted-houses.md`). THE node list SHALL use the same keys with the node id as the last key. A node's `fixCost` is the highest Step cost among its incident Steps that its closed paths use.
4. EACH edge entry SHALL have `from`, `to`, `kind`, `kinds` (all edge kinds of the Step), `closesPaths` (ids in path order), `closes`, `of` (Y), `fixCost`, `rule` (id), `fix` (the rule's fix text), `reason`, `label` ("closes X of Y paths"), and the primary edge's evidence. EACH node entry SHALL have `node`, `type`, `closesPaths`, `closes`, `of`, `fixCost`, `rule`, `label`.
5. `options.topN` (default 5, positive integer or `Infinity`) SHALL limit each list; `options.topEdges` and `options.topNodes` SHALL override it per list. `options.minCloses` (default 1) SHALL drop candidates that close fewer paths.
6. WHEN there are no attack paths, THE result SHALL be empty lists and `totalPaths` 0, not an error.
7. THE first edge SHALL close at least as many paths as every other edge.

### Requirement 6: Minimal fix set (minimum-cost cut)
**User Story:** As a user facing a hard cloud with no single choke point, I want the cheapest set of fixes that leaves no way to any crown jewel.

#### Acceptance Criteria
1. THE engine SHALL export `minimalFixSet(graph, options?)` returning the minimum-cost Cut between `internet` and the set of all crown jewels over the WHOLE graph (all Attacker Edges, all routes, not only Current Attack Paths).
2. THE computation SHALL be a max-flow / min-cut on the Steps: capacity of a Step = its Fix Cost (all costs are positive integers); a virtual sink joined to every crown jewel with unlimited capacity; the source is `internet`; parallel edges are one Step. It SHALL be exact for any graph size (no greedy fallback), polynomial, and finish for a 500-resource scan inside the 3 second budget.
3. AMONG minimum-cost Cuts THE result SHALL be the one with the fewest Steps, then the lexicographically smallest sorted `from>to>kind` list (the rule in `haunted-houses.md`). THE design SHALL state the algorithm that gives exactly this tie-break.
4. THE result SHALL have `steps` (sorted by `from>to>kind`; each with the same fields as an edge choke point entry; `closesPaths` lists only Current Attack Paths it closes and may be empty), `cost` (total), and `flow` (the max-flow value, equal to `cost`).
5. WHEN no crown jewel is reachable from `internet` (or there are no crown jewels), THE set SHALL be empty with cost 0. A jewel that is itself an entry point SHALL make its `internet -> jewel` Step part of the Cut unless a cheaper Cut contains it anyway.
6. AFTER removing the Cut's Steps from the graph, NO route SHALL exist from `internet` to any crown jewel (checked by BFS on the full graph), and removing any single Step of the Cut SHALL re-open at least one route (the Cut is minimal).
7. FOR the three haunted houses the result SHALL equal `minimalFixSet` of `expected.json` (Requirement 9). The edge cost used SHALL be the same `stepFixCost` as in the choke point list.
8. (Added after the first run on the Possessed Lab.) THE function SHALL accept the resolved `requiredAccess` of the scan. A Step that holds a required edge (any of its parallel kinds) SHALL NOT be part of the result. WHEN no cut avoids every required Step, THE result SHALL be the cheapest cut as if nothing were required, with `removesRequiredAccess: true`; otherwise `false`. `scan()` passes `ScanInput.requiredAccess`. A house key MAY declare `requiredAccess` (optional field of `expected.schema.json`); `chokePoints` are not affected by it.

### Requirement 7: Property-based tests
**User Story:** As a maintainer, I want properties that hold for any graph.

#### Acceptance Criteria
1. WITH fast-check (at least 100 runs, printed seed), THE suite SHALL check on generated graphs (reusing `test/properties/analysis-generators.ts`):
   - adding an edge never shrinks any blast radius (graph-model property 1: every previously reached node is still reached with a hop distance that is not larger, and `totalSensitivity` does not decrease);
   - the blast radius always contains the start node's direct successors (graph-model property 5), with `hops` 1, except the start node itself;
   - removing the top choke point never increases the number of attack paths (analysis re-run with `k` larger than the possible path count, `K_ALL`), and the number it removes equals its `closes`;
   - `closes` counted from the path list equals the paths lost when the Step (or node) is removed and the analysis is re-run;
   - `maxHops` monotonicity: a larger `maxHops` never shrinks the radius, and `maxHops` >= node count equals unlimited;
   - hop distances in a blast radius equal brute-force shortest distances;
   - **minimal fix set, reachability:** after removing the set from the graph, NO route exists from `internet` to any crown jewel, checked by BFS on the full graph (not on the listed paths);
   - **minimal fix set, optimality:** on small generated graphs (at most 12 Steps) the set's total cost is <= the cost of every other Cut found by brute force over all Step subsets, equals the brute-force minimum, and the fewest-Steps then lexicographic tie-break equals the brute-force choice;
   - **minimal fix set, minimality:** removing any one Step of the set leaves it no longer a Cut; `flow` equals `cost`;
   - `chokePoints` and `minimalFixSet` are deterministic (shuffled input order gives a deep-equal result) and sorted by the rules above;
   - `leakSimulation` radius equals `blastRadius` for the same node and options.
2. THE generators SHALL produce cycles, parallel edges of several kinds, conditional edges, isolated nodes, nodes with no outgoing edges, jewels reachable only through other jewels, unreachable jewels, and pinned jewels of any node type, with enough edges that most cases have routes.
3. EACH property test SHALL name the numbered property it covers in `graph-model.md` or in this spec.

### Requirement 8: `scan()` integration and public API
**User Story:** As an app developer, I want these in the one call and the public API, with no extra wiring.

#### Acceptance Criteria
1. `scan(input)` SHALL return `chokePoints` with `edges` = EVERY edge choke point that closes at least `min(2, totalPaths)` paths (the listing rule of `haunted-houses.md`), `nodes` = the top 5 node choke points, and `totalPaths`; and `minimalFixSet`. Zod schemas SHALL be exported.
2. Blast radius SHALL NOT be computed inside `scan()`. It is computed on demand by `blastRadius` and `leakSimulation`.
3. THE public API (`packages/engine/src/index.ts`) SHALL export `blastRadius`, `leakSimulation`, `chokePoints`, `minimalFixSet`, `estimateFixCost`, `stepFixCost`, and their result types and schemas. `apps/*` SHALL import them only through `@hauntedcloud/engine`.
4. THE same code SHALL run in Node and in the browser: no `fs`, no `child_process`, nothing from `apps/*`.
5. A 500-resource scan including choke points and the minimal fix set SHALL stay inside the 3 second budget; one `blastRadius` call on that graph SHALL finish in well under 100 ms.
6. NONE of these functions SHALL mutate its input or write anything; fixes are described by edge, rule and text, never applied.

### Requirement 9: Answer key reproduction (snapshot tests)
**User Story:** As a maintainer, I want the haunted houses to prove the choke point logic.

#### Acceptance Criteria
1. FOR each directory in `fixtures/haunted-houses/*/`, THE test SHALL scan `plan.json` and compare `chokePoints` (`from`, `to`, `kind`, `closesPaths`, `fixCost`) and `minimalFixSet` (`from`, `to`, `kind`, `fixCost`) with `expected.json` exactly, including order. The `fix` text SHALL NOT be compared.
2. THE `chokePoints` comparison SHALL use the scan's `edges` list (listing rule `min(2, totalPaths)`).
3. THE test SHALL discover houses by listing the directory, so a new house is covered with no code change.
4. A failing comparison SHALL print a readable diff naming the house and the edge.
5. `npm run snapshots` SHALL also rewrite `chokePoints` and `minimalFixSet` (keeping `fix` text, every other field, key order, 2-space indentation, trailing newline); `--check` SHALL report a difference. It stays a review aid, never CI. The answer keys are the contract: a difference is reported and discussed, never fixed by editing the key silently.
6. THE test SHALL assert the single-chain cases explicitly: the Manor lists all three edges, the Asylum lists the five edges that close both paths, and `minimalFixSet` of each house closes every route (BFS on the full graph).
7. THE fixture consistency test of the `haunted-houses` spec SHALL follow the updated definition: `minimalFixSet` closes all listed paths and has the minimum total `fixCost` (brute force over the edges of the listed paths), then fewest edges, then sorted keys.

### Requirement 10: Documentation and steering
**User Story:** As a judge or contributor, I want the rules written down.

#### Acceptance Criteria
1. THE steering files SHALL be updated BEFORE the design: `graph-model.md` (blast radius, choke point and minimal fix set definitions), `security-rules.md` (rubric FC-1 to FC-15), `haunted-houses.md` (minimum-cost cut definition) and the description of `minimalFixSet` in `expected.schema.json`. These are done with this requirements document; `game-design.md` gets the new colour tokens (Requirement 11) before UI code.
2. THE `haunted-houses` spec design and tasks that say "minimum hitting set" SHALL be updated to the new definition (cost first, then fewest edges, then keys).
3. `docs/` SHALL get a one-page `BLAST_RADIUS.md` (what is computed, the closes rule, the min-cut idea, an Asylum example).
4. NO Halloween name SHALL appear in engine code, in the analyst view code or in this feature's tests ("red fog", "bottleneck bridge" stay in the UI theme).

### Requirement 11: Analyst view: blast radius on click and choke point edges
**User Story:** As an analyst, I want to click a resource and see what an attacker gets from it, and see which edges to cut first, so that the engine's answers can be checked visually.

#### Acceptance Criteria
1. WHEN a node is selected, THE "Blast radius" panel SHALL call the engine (`blastRadius`, or `leakSimulation` for an identity, a secret or a credential holder) through `@hauntedcloud/engine` and show: number of nodes reached, number of crown jewels reached (with their names), total sensitivity, and the reached nodes grouped by hop distance as text. For a leak subject the panel SHALL also show `reachableFromInternet` and the attack path ids it lies on.
2. THE graph SHALL highlight the reached nodes by hop ring: each reached node gets a style by its `hops` value (rings 1, 2 and 3 or more distinct) and the selected node its own style; the hop number SHALL ALSO be shown as text (in the panel list and appended to the node label), so colour is never the only carrier. Clearing the selection SHALL remove the highlight.
3. THE UI SHALL compute nothing: reached set, hops, counts and sensitivity sums come from the engine result; the UI only maps them to styles and text. A test SHALL fail if the analyst code contains its own graph traversal.
4. THE graph SHALL draw every edge of each choke point Step in `scan().chokePoints.edges` in a distinct colour token and a thicker line, and SHALL list this in the legend. THE detail panel of such an edge SHALL say "closes X of Y paths", the fix cost, the rule id and the fix text, as plain text. THE minimal fix set SHALL be marked in the same panel as text ("in the minimal fix set").
5. THE new colours SHALL be tokens in `game-design.md` (added first), consumed through the existing `tokens.ts`, with the existing WCAG contrast test extended to them. No component SHALL hard-code a colour.
6. THE panel SHALL replace only the body of the existing `BlastRadiusPanel` placeholder (props contract unchanged except for the engine result it receives). The "Attack paths" placeholder SHALL stay unchanged.
7. A Playwright test SHALL load a built-in house, click a node, and check that (a) the panel's reached count and crown-jewel count equal the numbers the engine returns for that node (computed in the test through the engine), (b) the highlighted node count in the graph equals the reached count, (c) the choke point edges are styled distinctly and the detail panel of one says "closes X of Y paths" with the engine's numbers, and (d) clearing the selection removes the highlight. It SHALL use the existing e2e hook pattern (`window.__hcTest` only in the e2e build) to read graph styles.
8. ALL plan-derived strings SHALL be rendered as text only, as elsewhere in the analyst view.

## Decisions recorded from review
1. Fix cost: ordered rule list in `fix-cost.ts`, each rule = the fix + reason, rubric kept in sync in `security-rules.md` (done, FC-1 to FC-15). None of the 14 recorded costs needs a key change under the rubric (hand check); to be confirmed by test.
2. Parallel edges: the candidate is the Step; its cost is the max of its kinds.
3. Node choke points: a separate list; answer keys stay edge-only.
4. UI: included as Requirement 11.
5. `scan()`: all choke edges that pass the listing rule, top 5 nodes, `minimalFixSet`; blast radius on demand.
6. `minimalFixSet` is the minimum-cost cut over the whole graph (max-flow / min-cut), not a hitting set over listed paths. This changes the previous definition (smallest size first) to cost first; the three keys are expected to be unchanged and are verified by test.

## Points for the design to settle (not blocking requirements)
- Source of "admin-equivalent" and of the world-open ports (Requirement 3.7), and any parser change with its snapshot impact.
- Algorithm for the exact tie-break "fewest Steps, then lexicographically smallest keys" on top of the min-cut (Requirement 6.3).
- Whether the "hop ring" highlight reuses the existing concentric layout or only styles (this spec assumes styles only; the layout stays centred on `internet`).
