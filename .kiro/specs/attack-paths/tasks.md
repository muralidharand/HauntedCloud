# Implementation Plan
Order: constants and types first (1), then the graph inputs the analysis needs (exposure derivations 2, write edges 3), then the analysis (4 to 6), `scan()` wiring (7), tests against the answer keys (8, 9), docs (10), checkpoint (11). Requirement numbers refer to `requirements.md`. Commit after each top-level task. No task needs Terraform or network access; the committed `plan.json` files are the inputs. The answer keys in `fixtures/haunted-houses/*/expected.json` are the contract: if a task changes a key's `entryPoints`, `crownJewels` or `attackPaths`, stop and report, never edit the key.

- [ ] 1. Constants, types and open decisions
  - [ ] 1.1 `scoring/constants.ts`: `CONDITIONAL_PENALTY`, `CONDITIONAL_FACTOR`, `VULN_RAISE`, `ADMIN_PORT_RAISE`, `ALL_PORTS_RAISE`, `MAX_STEP_WEIGHT` with the values in `risk-scoring.md`
    - _Requirements: 6.2_
  - [ ] 1.2 `analysis/types.ts`: zod schemas and inferred types for `EdgeDetail`, `EntryPoint`, `CrownJewel`, `PathStep`, `Risk`, `AttackPath`; add `entryPoints`, `crownJewels`, `attackPaths` (default `[]`) to `ScanResultSchema`; change the `kPathsPerJewel` default from 3 to 5 in `ScanOptionsSchema` and `ScanInputSchema`; update tests and snapshots that print the default
    - _Requirements: 5.1, 5.4, 5.5, 7.1, 7.2_
  - [x] 1.3 Decisions applied: `prod` / `production` whole-token tag gives 0.5 on `data` (`graph-model.md`, `sensitivity.ts`, tests; engine tests pass, parser snapshots and every `crownJewels` list unchanged); port rules documented in `risk-scoring.md` and `security-rules.md`, `ADMIN_PORTS` and port fact ids added to `parsers/aws/facts.ts`
    - _Requirements: 1.3, 3.4_

- [ ] 2. Internet exposure derivations
  - [ ] 2.1 Audit: list which sources in the `risk-scoring.md` table the mapper/linker already derives (security groups, load balancer, Lambda URL, API Gateway, OIDC, chatbot) and which are missing; write the result in the task notes. Add missing resource types to `parsers/aws/type-map.ts` (`aws_s3_bucket_acl`, `aws_s3_bucket_policy`, `aws_s3_bucket_public_access_block`, snapshot types)
    - _Requirements: 1.1, 1.6_
  - [ ] 2.2 `parsers/aws/exposure.ts`: `sgWorldOpen` (0.0.0.0/0 and ::/0, every port, ports in evidence; add `net:admin-port-open:<port>` and `net:all-ports-open` findings from `facts.ts` to the exposed node), `lambdaUrlPublic`, `apiRouteUnauthenticated`, `rdsPublic`; wire missing ones into the mapper/linker through `fromInternet`; set `exposure` > 0 on every node that receives an internet edge
    - _Requirements: 1.1, 1.2, 1.3, 1.7_
  - [ ] 2.3 S3 public exposure: `s3PublicRoutes` (ACL route, policy route, public access block, Unknown flag finding); `read` edge from `internet`
    - _Requirements: 1.1, 1.4_
  - [ ] 2.4 Public snapshots: EBS create-volume permission for group `all`, RDS snapshot shared with `all`; snapshot node type `data`
    - _Requirements: 1.1_
  - [ ] 2.5 Unknown exposure values: conditional edge plus `unknown:<attribute>` finding
    - _Requirements: 1.5_
  - [ ] 2.6 Unit tests: positive and negative per source; port findings (22 inside a 20-25 range, 22 alone, port 80 gives no admin finding, range 20-3400 gives the admin ports it covers and no all-ports finding, protocol `-1` and 0-65535 give ONLY `net:all-ports-open`, `::/0`; edge weight and confidence unchanged by the findings); the three houses still scan with unchanged `entryPoints` (compare to the keys)
    - _Requirements: 1.6_

- [ ] 3. `write` edges
  - [ ] 3.1 Verify the write action names with the AWS docs MCP (`s3:PutObject`, `dynamodb:PutItem`, `secretsmanager:PutSecretValue`); add the probes to `parsers/aws/action-classes.ts` only
    - _Requirements: 4.1_
  - [ ] 3.2 Linker: derive `write` edges identity -> data/secret through `allows()` (allow = certain, unknown = conditional, deny = none); none to `compute`
    - _Requirements: 4.1_
  - [ ] 3.3 Regenerate the parser snapshot (`test/parsers/__snapshots__/houses.test.ts.snap`) once; review that the diff contains only added `write` edges and counts derived from them; check fixture README counts and the analyst-view Playwright expectations that mention edge counts
    - _Requirements: 4.5_
  - [ ] 3.4 Unit tests: `s3:*` on `*` gives read + write; only `GetObject` gives read; only `PutObject` gives write; conditional policy gives conditional write; secret and table cases
    - _Requirements: 4.1_

- [ ] 4. Entry points, crown jewels, collapse
  - [ ] 4.1 `analysis/entry-points.ts`: `describeEntryPoints(graph)` on top of `listEntryPoints`; `describeCrownJewels(graph, pins)` with `reason`; sorted
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3_
  - [ ] 4.2 `analysis/collapse.ts`: `effectiveWeight`, `collapseEdges`, primary edge selection by `(effectiveWeight, kind)`, step confidence (certain if any edge is certain), drop self-loops
    - _Requirements: 4.2, 4.3, 5.6_
  - [ ] 4.3 Unit tests for 4.1 and 4.2 (identity entry, pin of a compute node, `both`, `read` before `write`, certain parallel edge)
    - _Requirements: 2, 3, 4_

- [ ] 5. Yen's k-shortest simple paths
  - [ ] 5.1 `analysis/k-shortest.ts`: binary-heap Dijkstra with `(distance, node id)` tie-break and removed node/edge sets; Yen as in the design; candidates deduplicated and sorted by `(weight, nodes.join('>'))`
    - _Requirements: 5.1, 5.2, 5.8_
  - [ ] 5.2 Unit tests: diamond, ladder, cycle, parallel-edge collapse, ties, `k` above the path count, `k = 1`, unreachable target, direct neighbour
    - _Requirements: 5.1, 5.2, 5.7_

- [ ] 6. Attack path analysis and risk
  - [ ] 6.1 `scoring/risk.ts`: `isVulnerabilityFinding`, `scorePath` with the formulas in `risk-scoring.md` (vulnerability, admin-port and all-ports raises stack; each finding type counts once); confirm the finding text used by the possessed-lab fixture (fake advisory `EXAMPLE-CVE-0000-0001`) matches `isVulnerabilityFinding`; if the mapper writes it in another shape, change the matcher in `risk-scoring.md` first
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [ ] 6.2 `analysis/attack-paths.ts`: `analyzeAttackPaths` (per-jewel Yen, steps with technique and evidence, merge, sort, ids, confidence, risk)
    - _Requirements: 5.1 to 5.9_
  - [ ] 6.3 Unit tests: worked examples (manor P1 score 90, asylum P2 score 82), conditional ranking (stored weight unchanged, path flagged, not dropped), vulnerability raises exploitability only, pinned jewel with sensitivity 0, jewel that is an entry point, no-path jewel
    - _Requirements: 5.6, 5.7, 5.9, 6_
  - [ ] 6.4 Performance test: synthetic 500-resource graph analyzed in under 1 second
    - _Requirements: 5.8_

- [ ] 7. `scan()` and public API
  - [ ] 7.1 `scan.ts`: call `analyzeAttackPaths` after the build; return `entryPoints`, `crownJewels`, `attackPaths`; validate `kPathsPerJewel`
    - _Requirements: 7.1, 7.2, 7.5_
  - [ ] 7.2 `index.ts`: export `analyzeAttackPaths`, result types and schemas, `isVulnerabilityFinding`, constants; extend the API test and the architecture test (no Node-only imports, no `apps/*` imports, constants defined once)
    - _Requirements: 7.3, 7.4_

- [ ] 8. Answer key snapshot tests
  - [ ] 8.1 `test/analysis/houses-paths.test.ts`: list `fixtures/haunted-houses/*/`, scan each `plan.json`, compare `entryPoints`, `crownJewels`, `attackPaths` (id, nodes, edgeKinds, totalWeight) to `expected.json` including order; assert no conditional path, `rankWeight == totalWeight`, and non-empty `technique` and `evidence` on every step; readable diff on failure; ignore `chokePoints` and `minimalFixSet`
    - _Requirements: 8.1 to 8.5_
  - [ ] 8.2 `npm run snapshots`: make the script regenerate only the engine-owned fields (`entryPoints`, `crownJewels`, `attackPaths`) and leave the rest untouched; document it as a review aid, not for CI
    - _Requirements: 8.6_

- [ ] 9. Property tests
  - [ ] 9.1 Extend generators: cycles, parallel edges of several kinds, conditional edges, unreachable and pinned jewels, jewel that is an entry point, vulnerability findings
    - _Requirements: 9.2_
  - [ ] 9.2 Properties (100+ runs each): path validity; removal never creates a path (large `k`); determinism incl. shuffled resources; Yen equals brute force; conditional flip removes no path; vulnerability or port finding changes no path and never lowers a score; more open ports never lower a score; all-ports-open >= any single admin port; collapse adds no path; factors in 0..1 and integer score 0..100; output order and ids
    - _Requirements: 9.1, 9.3_

- [ ] 10. Docs
  - [ ] 10.1 Update `.kiro/steering/iac-parsing.md` (`write` and exposure derivations implemented), mark `iac-parsers/tasks.md` item 15 done by this spec, add a short formulas pointer in `docs/`
    - _Requirements: 10.1, 10.2, 10.3_

- [ ] 11. Checkpoint
  - [ ] 11.1 Run `npm run lint`, `npm run test:engine`, `npm run test:rules` and the Playwright smoke tests; confirm the three houses match their keys; ask the user if anything is unclear
