# Implementation Plan
Order: constants and types first (1), then the graph inputs the analysis needs (exposure derivations 2, write edges 3), then the analysis (4 to 6), `scan()` wiring (7), tests against the answer keys (8, 9), docs (10), checkpoint (11). Requirement numbers refer to `requirements.md`. Commit after each top-level task. No task needs Terraform or network access; the committed `plan.json` files are the inputs. The answer keys in `fixtures/haunted-houses/*/expected.json` are the contract: if a task changes a key's `entryPoints`, `crownJewels` or `attackPaths`, stop and report, never edit the key.

- [x] 1. Constants, types and open decisions
  - [x] 1.1 `scoring/constants.ts`: `CONDITIONAL_PENALTY`, `CONDITIONAL_FACTOR`, `VULN_RAISE`, `ADMIN_PORT_RAISE`, `ALL_PORTS_RAISE`, `MAX_STEP_WEIGHT` with the values in `risk-scoring.md`
    - _Requirements: 6.2_
  - [x] 1.2 `analysis/types.ts`: zod schemas and inferred types for `EdgeDetail`, `EntryPoint`, `CrownJewel`, `PathStep`, `Risk`, `AttackPath`; add `entryPoints`, `crownJewels`, `attackPaths` (default `[]`) through `AnalyzedScanResultSchema = ScanResultSchema.extend(...)` in `analysis/types.ts` (model.ts cannot import analysis code without a cycle; `scan()` returns `AnalyzedScanResult` in task 7); change the `kPathsPerJewel` default from 3 to 5 in `ScanOptionsSchema` and `ScanInputSchema`; update tests and snapshots that print the default
    - _Requirements: 5.1, 5.4, 5.5, 7.1, 7.2_
  - [x] 1.3 Decisions applied: `prod` / `production` whole-token tag gives 0.5 on `data` (`graph-model.md`, `sensitivity.ts`, tests; engine tests pass, parser snapshots and every `crownJewels` list unchanged); port rules documented in `risk-scoring.md` and `security-rules.md`, `ADMIN_PORTS` and port fact ids added to `parsers/aws/facts.ts`
    - _Requirements: 1.3, 3.4_

- [x] 2. Internet exposure derivations
  - [x] 2.1 Audit (done). Already derived before this spec: security group ingress for `aws_instance` and `aws_lb` (inline `ingress` blocks only), internet-facing load balancers, Lambda function URL `authorization_type = NONE`, REST API methods with authorization `NONE` and no authorizer, OIDC wildcard `sub` (`assume`), chatbot (`prompt`). Findings existed for RDS `publicly_accessible` and S3 public ACL but NO edge. Missing and added: RDS edge, S3 ACL and policy edges with public access block, standalone security group rule resources (`aws_security_group_rule`, `aws_vpc_security_group_ingress_rule`), port findings. Not covered (kept out of scope): HTTP API (`aws_apigatewayv2_*`, deferred in iac-parsers), direct-public ECS services, security groups on Lambda/ECS without a load balancer. New satellite types added to `type-map.ts`: the two rule types and `aws_s3_bucket_acl`, `aws_s3_bucket_policy`, `aws_s3_bucket_public_access_block`
    - _Requirements: 1.1, 1.6_
  - [x] 2.2 `parsers/aws/exposure.ts` (pure): `readIngress` (moved out of the linker, now also reads standalone rule resources; evidence text unchanged), `portFindings`, `coversAllPorts`; linker calls them for instances and load balancers and adds `net:` findings to the exposed node; RDS edge in the linker. The numeric `exposure` attribute stays unset by the mapper (see requirement 1.7 as revised); the Lambda URL and API Gateway derivations already existed and were left in place
    - _Requirements: 1.1, 1.2, 1.3, 1.7_
  - [x] 2.3 S3: `isPublicAcl`, `routeBlock`, `publicReadPolicy`; linker emits one `read` edge from `internet` per bucket (certain if any route is certain, evidence lists every route)
    - _Requirements: 1.1, 1.4_
  - [x] 2.4 Public snapshots: `isPublicSnapshot` as a pure function only. The Terraform AWS provider has no argument that sets group `all` (account ids only), so there is nothing to derive from plan.json; wiring is for a live or CLI JSON source
    - _Requirements: 1.1_
  - [x] 2.5 Unknown values: RDS `publicly_accessible` Unknown gives a conditional edge (and the existing `unknown:publicly_accessible`); Unknown S3 policy gives a conditional edge and `unknown:policy`; Unknown block flags do not suppress the route and add `unknown:<flag>`. Load balancer `internal` and instance public IP Unknown keep the earlier finding-only behavior
    - _Requirements: 1.5_
  - [x] 2.6 Tests in `test/parsers/exposure.test.ts` (42): positive and negative per source, port findings (22 in 20-25, 80, 20-3400 gives five admin ports and no all-ports finding, `-1` and 0-65535 give only `net:all-ports-open`, `::/0`, findings leave weight and confidence unchanged), standalone rule resources, RDS (open, closed groups, no groups, false, absent, Unknown), S3 (ACL, bucket `acl`, policy, condition, specific principal, block flags, Unknown flag, Unknown policy, two routes). The three houses keep their `entryPoints`, `crownJewels` and paths; the only snapshot change is the added finding `net:admin-port-open:22` on the manor instance
    - _Requirements: 1.6_
- [x] 3. `write` edges
  - [x] 3.1 Action names verified with the AWS docs MCP (Service Authorization Reference, access level Write): `s3:PutObject` (resource `object`, so the probe resource is `<bucket arn>/*`), `dynamodb:PutItem` (resource `table`), `secretsmanager:PutSecretValue` (resource `Secret`). Probes added to `parsers/aws/action-classes.ts` as `WRITE_PROBES`
    - _Requirements: 4.1_
  - [x] 3.2 Linker derives `write` edges identity -> data/secret through `allows()` (allow = certain, unknown = conditional, deny = none); none to `compute` or RDS
    - _Requirements: 4.1_
  - [x] 3.3 Parser snapshot regenerated deliberately for manor and asylum; the diff holds only one added `write` edge in each (manor: web role -> customers bucket via `s3:*`; asylum: admin role -> db password secret via `*`) plus the earlier manor finding `net:admin-port-open:22`; possessed-lab is unchanged. The old brute-force path enumeration in `test/parsers/houses.test.ts` now collapses parallel edges (primary = lowest weight, then kind) like the engine will; `linker.test.ts` and `terraform-plan-source.test.ts` expectations list read + write. Fixture READMEs and `apps/web` unit tests (7 files) have no edge counts to update. The Playwright e2e suite was NOT run here
    - _Requirements: 4.4, 4.5_
  - [x] 3.4 Tests in `test/parsers/write-edges.test.ts`: `s3:*` gives read + write, `GetObject` only gives read, `PutObject` only gives write, object ARN needed, explicit Deny removes write only, conditional Allow gives conditional write, DynamoDB and secrets probes, read-only actions give no write, no write to compute or RDS, probes limited to s3 / dynamodb / secrets-manager
    - _Requirements: 4.1_
- [x] 4. Entry points, crown jewels, collapse
  - [x] 4.1 `analysis/entry-points.ts`: `describeEntryPoints(graph)` on top of `listEntryPoints`; `describeCrownJewels(graph, pins)` with `reason`; sorted
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3_
  - [x] 4.2 `analysis/collapse.ts`: `effectiveWeight`, `collapseEdges`, primary edge selection by `(effectiveWeight, kind)`, step confidence (certain if any edge is certain), drop self-loops
    - _Requirements: 4.2, 4.3, 5.6_
  - [x] 4.3 Unit tests for 4.1 and 4.2 (identity entry, pin of a compute node, `both`, `read` before `write`, certain parallel edge); 22 tests in `collapse.test.ts` and `entry-points.test.ts`, including a check that the three houses' entry points (node, edgeKind) and crown jewels equal their answer keys
    - _Requirements: 2, 3, 4_

- [x] 5. Yen's k-shortest simple paths
  - [x] 5.1 `analysis/k-shortest.ts`: binary-heap Dijkstra with `(distance, node id)` tie-break and removed node/edge sets; Yen as in the design; candidates deduplicated and sorted by `(weight, nodes.join('>'))`
    - _Requirements: 5.1, 5.2, 5.8_
  - [x] 5.2 Unit tests: diamond, ladder, cycle, parallel-edge collapse, ties, `k` above the path count, `k = 1`, unreachable target, direct neighbour; plus two fast-check properties already in `k-shortest.test.ts` (Yen equals brute force on random graphs of up to 7 nodes, 300 runs; determinism under edge and node reordering, 100 runs), which cover the Yen-vs-brute-force part of task 9.2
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
