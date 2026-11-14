# Implementation Plan

Order: parser facts first (the fix cost rules read them), then the shared BFS, then each analysis, then `scan()`, answer keys, properties, docs, and last the analyst view. Steering files (`graph-model.md`, `security-rules.md`, `risk-scoring.md`, `haunted-houses.md`, `game-design.md`) and the `expected.schema.json` description were already updated with the requirements and design; nothing below changes them again unless a task says so. Answer keys (`expected.json`) are the contract: a mismatch is reported to the user, never fixed by editing the key or by adding a rule shaped to match it.

Run engine tests with `npm run test:engine`, web tests with `npm test`, and finish with `npm run lint`. Run property tests several times (a wrong property can pass on early seeds).

- [x] 1. Parser facts: `iam:admin-equivalent` and `net:service-port-open`
  - [x] 1.1 Add `packages/engine/src/graph/findings.ts` (plain constants: `IAM_ADMIN_EQUIVALENT`, `NET_SERVICE_PORT_OPEN`, `NET_ALL_PORTS_OPEN`, `NET_ADMIN_PORT_PREFIX`) and make `parsers/aws/facts.ts` import and re-export them, so there is one definition and `analysis/` never imports `parsers/`. Add `FACTS.IAM_ADMIN_EQUIVALENT`.
    - _Requirements: 3.7_
  - [x] 1.2 `parsers/aws/exposure.ts` `portFindings`: add `net:service-port-open` for a tcp/udp rule that is not all-ports, has both ports known, and has more ports in `[from, to]` than `ADMIN_PORTS` inside it. All-ports rules still add only `net:all-ports-open`; other protocols add nothing. Unit tests: `22-22` no, `3306-3306` no, `80-80` yes, `20-3400` yes (and its admin ports), `-1` no, icmp no, unknown ports no.
    - _Requirements: 3.7_
  - [x] 1.3 `parsers/aws/linker.ts` identity permissions loop: after the empty-set `continue`, probe `'*'` and `'iam:*'` on resource `'*'` with the same `explain` / `strongest` / `confidenceOf` helpers as the read probes and `addFinding(address, FACTS.IAM_ADMIN_EQUIVALENT)` only for a certain verdict. Unit tests: `Action: *` on `*` yes; `iam:*` on `*` yes; `s3:*` no; admin with a `Condition` no; admin limited to one resource ARN no. Check whether role policy attachments of plan-declared policies already feed `policiesOf` (note the answer in the task log); add no ARN special case for `AdministratorAccess`.
    - _Requirements: 3.7_
  - [x] 1.4 Regenerate the parser snapshots once. Review the diff: it must contain only added `iam:admin-equivalent` and `net:service-port-open` findings. Run the attack-path snapshot tests: entry points, crown jewels, paths and scores of the three houses must be unchanged.
    - _Requirements: 3.7, 9.1_

- [x] 2. Shared BFS
  - [x] 2.1 `analysis/basics.ts`: add `bfsFrom(graph, start, maxHops?) -> { distances, via, truncated }`. Same edge set as today; each frontier sorted by id before expansion so `via` is the smallest-id predecessor; `truncated` true when `maxHops` stopped the search with an unvisited successor left; unknown start gives empty maps. `hopDistances(graph, from)` becomes `bfsFrom(...).distances`. Existing `hopDistances` tests must pass unchanged.
    - _Requirements: 1.1, 1.2, 1.4_
  - [x] 2.2 Unit tests for `bfsFrom`: `via` tie (two predecessors at the same distance), `maxHops` cut and `truncated`, `maxHops` equal to the exact depth (not truncated), cycle back to start, parallel edges, edge to a missing node.
    - _Requirements: 1.1 to 1.4_

- [x] 3. Result schemas and fix cost
  - [x] 3.1 `analysis/fix-types.ts`: zod schemas and types `BlastNode`, `BlastRadius`, `LeakSimulation`, `ChokeStep`, `ChokeNode`, `ChokePoints`, `MinimalFixSet` exactly as in the design (strict). Imports only `graph/model`.
    - _Requirements: 1.3, 1.4, 2.3, 5.4, 6.4_
  - [x] 3.2 `analysis/fix-cost.ts`: `FIX_RULES` FC-1 to FC-15 in table order (id, predicate, fix text, cost, reason, copied from the `security-rules.md` rubric), `makeFixCostContext`, `estimateFixCost` (accepts a graph or a context), `stepFixCost` (max cost; ties: lowest rule id in code-unit order). Result is `{ cost, rule, fix, reason }`.
    - _Requirements: 3.1 to 3.4_
  - [x] 3.3 `test/analysis/fix-cost.test.ts`: one positive and one near-miss case per rule; step max and rule tie; an internet `network` edge to a node with no port finding gives FC-15; the 14 recorded edges of the three houses (13 `chokePoints` plus the `agent_tools` edge of the Possessed Lab fix set) equal their recorded `fixCost`, with a readable message when not; a sync test that parses the `| FC-n | ... | cost |` rows of `.kiro/steering/security-rules.md` and compares ids and costs with `FIX_RULES` (fails when either changes alone).
    - _Requirements: 3.5, 3.6_

- [x] 4. Blast radius and leak simulation
  - [x] 4.1 `analysis/blast-radius.ts`: `blastRadius(graph, nodeId, { maxHops?, pins? })`, `isLeakSubject`, `leakSimulation(graph, subjectId, attackPaths?, options?)`. Validation errors are `GraphBuildError('INVALID_RESOURCE', ...)` naming the id (and type for a bad subject). `totalSensitivity` rounded to 4 decimals. Result sorted by `(hops, id)`; start excluded.
    - _Requirements: 1.1 to 1.8, 2.1 to 2.4_
  - [x] 4.2 `test/analysis/blast-radius.test.ts`: line graph, cycle back to start, `maxHops` and `truncated`, parallel edges, conditional edges included, node with no outgoing edges, `internet` as start, unknown id, invalid `maxHops` (0, -1, 1.5), crown jewels subset incl. a pin, `leakSimulation` accepts identity / secret / a node with a `credential` edge and rejects a data node with a message naming id and type, `reachableFromInternet` and `internetHops`, `onAttackPaths` from `scan()` of the Asylum. House case: the Asylum admin role's radius contains the secret and the database.
    - _Requirements: 1, 2_

- [x] 5. Choke points
  - [x] 5.1 `analysis/choke-points.ts`: `chokePoints(graph, attackPaths, options)` as designed (step key `from>to>kind` from the path step, interior nodes only as node candidates, `edgeIds` via `edgeKey`, cost via `stepFixCost`, node cost = highest incident step cost on its closed paths, sorting, `topN` / `topEdges` / `topNodes` / `minCloses`, `label`). Also `annotateFixSet(minimal, attackPaths)` that fills `closesPaths`, `closes`, `of`, `label` of fix set entries from the listed paths.
    - _Requirements: 4.1 to 4.4, 5.1 to 5.7_
  - [x] 5.2 `test/analysis/choke-points.test.ts`: ranking by closes, then cost, then key; node list separate and never containing `internet` or the path's own jewel; a parallel-edge step is one candidate listing all kinds and all edge ids; `minCloses`, `topN`, `topEdges`, `topNodes`, `Infinity`; no paths gives empty lists and `totalPaths` 0; first edge closes at least as many paths as any other.
    - _Requirements: 4, 5_

- [x] 6. Minimal fix set (minimum-cost cut)
  - [x] 6.1 `analysis/min-cut.ts`: array-based Dinic on integer capacities; network from `collapseEdges` plus a sink joined to every crown jewel with `INF`; capacity `cost * M + 1`, `M = stepCount + 1`; saturated-candidate list; greedy forcing in `from>to>kind` order with forced-in (removed) and forced-out (`INF`) steps; early stop at `|F| = count`; final BFS assertion that no jewel is reachable and `flow == cost`. `minimalFixSet(graph, { pins })` returns entries with `closesPaths: []` (filled by `annotateFixSet` in `scan()`). Empty set and cost 0 when no jewel is reachable or there are no jewels.
    - _Requirements: 6.1 to 6.7_
  - [x] 6.2 `test/analysis/min-cut.test.ts`: one chain (cheapest step wins), two disjoint families (one step each), a diamond with a cheap cut of two steps against an expensive single step (cost wins over count), equal cost with different step counts (fewer steps wins), equal cost and count with a key tie (smallest sorted list wins), jewel that is an entry point, jewel reachable only through another jewel, unreachable jewel, parallel edges costed at the max of their kinds, no jewels.
    - _Requirements: 6_

- [x] 7. `scan()` integration and public API
  - [x] 7.1 Extend `AnalysisResultSchema` in `analysis/types.ts` with `chokePoints` and `minimalFixSet` (defaults as in the design). `scan.ts`: compute `chokePoints` (`topEdges: Infinity`, `topNodes: 5`, `minCloses: max(1, min(2, total))`) and `annotateFixSet(minimalFixSet(...), attackPaths)` after `analyzeAttackPaths`; blast radius is not computed. `analyzeAttackPaths` is unchanged.
    - _Requirements: 8.1, 8.2_
  - [x] 7.2 `index.ts`: export `blastRadius`, `leakSimulation`, `isLeakSubject`, `chokePoints`, `minimalFixSet`, `annotateFixSet`, `estimateFixCost`, `stepFixCost`, `makeFixCostContext`, `FIX_RULES`, `bfsFrom`, and the schemas and types. Update `test/api.test.ts` (exports present, `scan()` shape, old serialized results still parse through the defaults, no Node-only import in `packages/engine/src`, `analysis/` does not import `parsers/`).
    - _Requirements: 8.3, 8.4_

- [x] 8. Answer key snapshot tests
  - Decision (user, after the first run): the Possessed Lab key kept its fix set by declaring equiredAccess (the ECS task role's reads of its own orders table and partner keys secret). minimalFixSet(graph, { pins, requiredAccess }) never cuts a step holding a required edge; when every cut would, it returns the cheapest cut with emovesRequiredAccess: true. Schema, steering, README and the haunted-houses spec were updated; no answer key value changed.
  - [x] 8.1 `test/analysis/houses-fixes.test.ts`: list `fixtures/haunted-houses/*/`; for each, scan `plan.json` and compare `chokePoints.edges` (`from`, `to`, `kind`, `closesPaths`, `fixCost`) and `minimalFixSet.steps` (`from`, `to`, `kind`, `fixCost`) with `expected.json` exactly, in order; ignore `fix` text; readable diff naming house and edge; Manor lists 3 edges, Asylum lists 5; BFS after removing the fix set reaches no jewel. If a house disagrees, STOP and report the difference to the user (expected suspect: Possessed Lab tie at cost 3).
    - _Requirements: 9.1 to 9.4, 9.6_
  - [x] 8.2 Extend `scripts/house-answers.ts` and `scripts/snapshots.ts` (`npm run snapshots`) to rewrite also `chokePoints` and `minimalFixSet`, keeping each entry's `fix` text, other fields, key order, 2-space indentation, trailing newline and line endings; `--check` writes nothing and exits 1 on a difference. Review aid, never CI; read the git diff after running it.
    - _Requirements: 9.5_
  - [x] 8.3 Update the fixture consistency test of the `haunted-houses` spec (and its property test of the brute-force helper): `minimalFixSet` closes all listed paths and has the minimum total `fixCost`, then fewest edges, then sorted keys. Update the `haunted-houses` design and tasks wording "minimum hitting set" accordingly.
    - _Requirements: 9.7, 10.2_

- [x] 9. Property-based tests
  - [x] 9.1 Extend `test/properties/analysis-generators.ts`: `arbFixCase` (at most 12 distinct node pairs, findings pool incl. `iam:admin-equivalent` and `net:service-port-open`, jewels reachable only through other jewels, unreachable jewels, pinned jewels of any type) and a brute-force cut helper (enumerate step subsets, BFS check, order by cost, size, sorted keys).
    - _Requirements: 7.2_
  - [x] 9.2 `test/properties/blast-radius.properties.test.ts` (`NUM_RUNS`, seed printed, each test names its property): graph-model 1 (adding an edge never shrinks a radius); graph-model 5 (direct successors with hops 1); removing the top choke point never increases the path count and removes exactly its `closes` (`K_ALL`); `closes` equals the paths lost after removing the step or node; `maxHops` monotone and equal to unlimited at node count; radius hops equal brute-force distances.
    - _Requirements: 7.1, 7.3_
  - [x] 9.3 Same file, fix set: after removing the set, BFS on the full graph reaches no jewel; total cost equals the brute-force minimum and is <= any other cut; tie-break equals the brute-force choice; dropping any one step reopens a route; `flow == cost`.
    - _Requirements: 6.6, 7.1_
  - [x] 9.4 Same file: determinism of all four functions under shuffled input (`reordered`), sorting rules of `chokePoints`, `leakSimulation` radius equals `blastRadius`. Run the file at least 5 times; fix a wrong property, never loosen it to pass.
    - _Requirements: 7.1_

- [x] 10. Performance
  - Measured on the dense 500-node graph: attack paths about 0.35 s, choke points about 6 ms, minimal fix set about 0.33 s, lastRadius about 2 ms (test: 	est/analysis/fix-performance.test.ts).
  - [x] 10.1 Add to the existing 500-node test: `scan()` with choke points and the fix set inside 3 s (best of 3, as the attack-paths test) and one `blastRadius` inside 100 ms. If the fix set is the slow part, report the timing before changing the design.
    - _Requirements: 6.2, 8.5_

- [x] 11. Documentation
  - [x] 11.1 `docs/BLAST_RADIUS.md`: what is computed, what "closes" means, choke points on listed paths versus the minimum-cost cut on the whole graph, the fix cost rubric pointer, an Asylum example (numbers taken from a real run).
    - _Requirements: 10.3_
  - [x] 11.2 Update `.kiro/steering/iac-parsing.md` with the two new findings (`iam:admin-equivalent`, `net:service-port-open`) as implemented. Confirm no Halloween name appears in engine code or tests of this feature.
    - _Requirements: 10.1, 10.4_

- [x] 12. Analyst view: tokens, session data, graph styling
  - [x] 12.1 `apps/web/src/analyst/tokens.ts`: add `blast` (`#F87171`) and `choke-point` (`#FB923C`) to `colors` and `BLAST_OPACITY = { 1: 0.75, 2: 0.5, 3: 0.3 }`. Update `tokens.test.ts` (steering table equality, including the opacities line) and `contrast.test.ts` (>= 3:1 on `background` for the two graphical tokens).
    - _Requirements: 11.5_
  - [x] 12.2 `load.ts`: add `chokeByEdgeId` and `fixSetEdgeIds` to `ScanSession`, built only by indexing the engine's `chokePoints.edges` and `minimalFixSet.steps` by `edgeIds`. `graph-elements.ts`: edge data `choke` and `fixSet`. Tests in `load.test.ts` and `graph-elements.test.ts`.
    - _Requirements: 11.4_
  - [x] 12.3 `graph-style.ts`: `edge[?choke]` (width 4, `choke-point` line and arrow, before the hover and selected rules); `node.blast-1/2/3` underlays with `blast` and `BLAST_OPACITY`, label `data(blastLabel)`.
    - _Requirements: 11.2, 11.4_

- [x] 13. Analyst view: panel, state, details, legend
  - Added beyond the plan: built-in houses pass the equiredAccess of their answer key to the scan (houses.ts, loadPlan(..., { requiredAccess })), so the Possessed Lab fix set shown in the page is the one in the key. last.ts picks the engine function; the hook also gives dgeIds, dgeStyle, classCount, 
odeLabel.
  - [x] 13.1 `state.ts`: `select` keeps `tab` when it is `'blast'`; update `state.test.ts`. `AnalystApp.tsx`: `useMemo` the engine result (`isLeakSubject ? leakSimulation : blastRadius`, with `attackPaths` and `pins`) when `tab === 'blast'` and a node is selected; pass it to the panel and to `GraphView`.
    - _Requirements: 11.1_
  - [x] 13.2 `GraphView.tsx`: prop `blast`; effect clears `blast-*` classes and `blastLabel`, then adds `blast-${min(hops, 3)}` and `"<name> (hop N)"` from the engine result only. Extend the e2e-only `__hcTest` hook with `classCount`, `edgeStyle`, `edgeIds('choke')` (same `NEXT_PUBLIC_E2E` guard; the existing test that a normal build has no hook must still pass).
    - _Requirements: 11.2, 11.3, 11.7_
  - [x] 13.3 `BlastRadiusPanel.tsx`: props `{ session, selection, result }`; title ("Blast radius" or "If this credential leaks"), reached count, crown jewels reached (count and names), total sensitivity, truncated note, reached nodes grouped by hop as text, leak block (`reachableFromInternet`, `internetHops`, attack path ids); hint when nothing is selected. `AttackPathsPanel` untouched. All plan-derived strings as text. `Inspector.tsx` passes the result.
    - _Requirements: 11.1, 11.6, 11.8_
  - [x] 13.4 `EdgeDetails.tsx`: choke block (`label`, fix cost, rule id, fix text, reason) and "In the minimal fix set". `Legend.tsx`: choke point edge and blast hop entries.
    - _Requirements: 11.4_
  - [x] 13.5 Component tests: panel numbers and lists equal the engine result passed in; `<img onerror=...>` in a node name renders as text; leak block shown only for a leak subject; edge details choke block; legend entries. Static test: no graph traversal code and no Halloween names under `src/analyst` (extend the existing wording test).
    - _Requirements: 11.3, 11.8, 10.4_

- [x] 14. Playwright check
  - [x] 14.1 `apps/web/e2e/blast-radius.spec.ts` (existing e2e server and hook): on the Asylum select an identity node on the canvas and open the Blast radius tab; compute the expected radius in the test with the engine; assert panel reached count and crown jewel count; `classCount('blast-1') + 'blast-2' + 'blast-3'` equals the reached count; the hook's choke edge ids equal the engine's `edgeIds`, their `edgeStyle` has width 4 and the `choke-point` colour and a non-choke edge does not; selecting a choke edge shows "closes X of Y paths" with the engine's numbers; clearing the selection leaves 0 blast classes. Repeat the choke and fix set checks on the Possessed Lab. Leave the dev server to the existing `scripts/e2e-server.mjs`.
    - _Requirements: 11.7_

- [x] 15. Final verification
  - Result: engine 1110 tests (47 files, run twice), web unit 146, Playwright 32 (20 existing, 12 new), 
pm run lint clean. Property tests were run 5 times in a row. A mutation of the tie-break order was caught by the unit tests, the properties and the Possessed Lab key. A screenshot of the Asylum blast radius was checked by eye. The vitest timeout of the engine was raised to 30 s because the parallel run exceeded the 5 s default in two tests that take 1 to 3 s alone (one of them not part of this spec).
  - [x] 15.1 Run `npm run test:engine` (property tests repeated), `npm test`, the Playwright suite, and `npm run lint` (ESLint and type check). Re-read the requirements and confirm each acceptance criterion has a passing test or a stated reason; report anything not verified (for example visual checks that need a mouse move).
    - _Requirements: all_
