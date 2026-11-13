# Requirements Document

## Introduction
The `attack-paths` feature is the first analysis in `packages/engine`. It turns the security graph into answers: which resources the internet can reach (entry points), which resources matter most (crown jewels), which routes lead from one to the other (attack paths), and how risky each route is (risk score). Every step of every path carries evidence and a MITRE ATT&CK technique.

Scope: the missing internet-exposure derivations in the AWS mapper/linker, the deferred `write` edges, entry point and crown jewel results in `scan()`, parallel-edge collapse, Yen's k-shortest simple paths, path confidence, risk scoring, and snapshot, unit and property tests against the three haunted houses.

Non-goals: choke points and `minimalFixSet` (the `blast-radius` spec), blast radius, toxic combinations, detection coverage, remediation, UI (the analyst-view placeholder panel is filled by a later task of that spec), Bedrock narration, any network or cloud write.

Constraints: follow `.kiro/steering/graph-model.md`, `.kiro/steering/risk-scoring.md` (all weights, factors, formulas and exposure sources are defined there and nowhere else), `.kiro/steering/haunted-houses.md`, `.kiro/steering/tech.md` (engine runs in the browser and Node, no Node-only APIs, a 500-resource plan scans in under 3 seconds) and `.kiro/steering/safety.md` (read-only; nothing is applied).

## Glossary
- **Entry Point**: a node with an incoming edge from `internet`, of any kind (`graph-model.md`).
- **Crown Jewel**: a `data` or `secret` node with sensitivity at or above `CROWN_JEWEL_THRESHOLD`, or a pinned node (`graph-model.md`).
- **Step**: one hop of a path. Parallel edges between the same node pair form one Step.
- **Primary Edge**: the first edge of a Step in `(effectiveWeight, kind)` order (`risk-scoring.md`).
- **Effective Weight**: `weight + CONDITIONAL_PENALTY` for a conditional edge, else `weight`. Used for ranking only.
- **Attack Path**: a simple path from `internet` to a Crown Jewel.
- **Path Confidence**: `certain` or `conditional` (see `risk-scoring.md`).
- **Risk Score**: integer 0..100 from exposure x exploitability x impact.
- **Vulnerability Finding**: a node finding matched by `isVulnerabilityFinding` (`risk-scoring.md`).
- **Port Finding**: `net:admin-port-open:<port>` or `net:all-ports-open` on an entry point node (`risk-scoring.md`).

## Requirements

### Requirement 1: Internet exposure derivation
**User Story:** As a cloud engineer, I want every internet-reachable resource to appear as an entry point, so that no exposure is missed.

#### Acceptance Criteria
1. THE AWS mapper and linker SHALL declare an `internet` edge (through `fromInternet`) for each exposure source in the table in `risk-scoring.md`: security group ingress from `0.0.0.0/0` or `::/0`, internet-facing load balancers, API Gateway routes with authorization `NONE`, Lambda function URLs with `authorization_type = NONE`, S3 buckets public by ACL or by an `Allow` policy statement with Principal `*`, publicly accessible RDS instances, and public EBS / RDS snapshots (the last as a pure function `isPublicSnapshot` only: the Terraform AWS provider cannot set group `all`, so it is not wired to plan.json).
2. THE derived edge SHALL have the kind given in that table, evidence with file, line and the attribute or statement that caused it, and SHALL NOT use `network` for a non-network exposure.
3. WHEN a security group rule is world-open, THE evidence SHALL list the port range and protocol; every port range and the "all traffic" protocol SHALL count as exposed (the edge exists).
   - THE mapper SHALL add the finding `net:admin-port-open:<port>` to the exposed node for each port of `ADMIN_PORTS` (22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200) inside the rule's range, and `net:all-ports-open` for protocol `-1` or a 0 to 65535 range. A protocol `-1` or 0 to 65535 rule gets only `net:all-ports-open`; an explicit range (for example 20-3400) gets `net:admin-port-open:<port>` for each admin port it covers.
   - THE port list and the finding ids SHALL be defined only in `parsers/aws/facts.ts`; these findings SHALL NOT change edge existence, weight or confidence.
4. WHEN an `aws_s3_bucket_public_access_block` with the relevant flags set to `true` exists for the bucket, THE bucket SHALL NOT get a public `read` edge for the matching route (ACL or policy). A missing block resource SHALL mean "no block". An Unknown flag SHALL count as "not blocking" and add the finding `unknown:<flag>`.
5. WHEN an exposure attribute of an S3 bucket policy, S3 public access block ACL, or RDS instance is Unknown (the load balancer `internal` and instance public IP cases keep their existing finding-only behavior), THE mapper SHALL emit the edge with `confidence: 'conditional'` and add the finding `unknown:<attribute>`. It SHALL NOT treat Unknown as safe, and SHALL NOT treat it as proven.
6. THE derivations that already exist for the three haunted houses SHALL keep producing the same edges. Each source in the table SHALL be covered by at least one unit test (plan fragment in, `fromInternet` edge out), and a negative test (not exposed) for each.
7. THE mapper keeps leaving the numeric `exposure` attribute unset (exposure facts are findings, per the first parser spec); the risk score treats an entry node with `exposure` 0 as 1 because its `internet` edge proves exposure (`risk-scoring.md`).

### Requirement 2: Entry point detection
**User Story:** As a user, I want the list of entry points with the way in, so that I know where an attacker starts.

#### Acceptance Criteria
1. THE engine SHALL list entry points using `listEntryPoints` from `analysis/basics.ts` (no second implementation). Result: one `EntryPoint` per node, sorted by node id in code-unit order.
2. EACH `EntryPoint` SHALL have `node`, `edgeKind` (kind of the primary `internet` edge, by the collapse rule), `edges` (every `internet -> node` edge with kind, technique, weight, confidence, evidence), `confidence` (`certain` if any of its edges is `certain`) and `techniques` (unique, sorted).
3. THE entry point node type SHALL NOT matter (an `identity`, `data` or `ai` node can be one).
4. `internet` SHALL NEVER be an entry point.

### Requirement 3: Crown jewel tagging
**User Story:** As a user, I want sensitive data stores and secrets marked automatically, with a manual override, so that the analysis targets what matters.

#### Acceptance Criteria
1. THE engine SHALL list crown jewels using `listCrownJewels` (automatic: `data` or `secret` with sensitivity >= `CROWN_JEWEL_THRESHOLD`, which covers the tags `pii`, `customer`, `secret` and `prod` through the sensitivity rule; plus pins). THE threshold SHALL NOT be written as a literal in this feature.
2. WHERE `ScanInput.crownJewelPins` names a node id or resource address, THE node SHALL be a crown jewel whatever its type or sensitivity (already resolved by the builder to node ids).
3. EACH `CrownJewel` result SHALL have `node`, `reason` (`'sensitivity'`, `'pin'` or `'both'`) and `sensitivity`. The list SHALL be sorted by node id.
4. THE `prod` / `production` tag rule (graph-model.md, Sensitivity rule): a `data` or `secret` node with that whole token in a tag key or value gets sensitivity 0.5, which is below `CROWN_JEWEL_THRESHOLD` and never makes a crown jewel alone. Tag rules combine with max (`pii` + `prod` = 0.9). The rule lives only in `graph/sensitivity.ts`. Every `expected.json` `crownJewels` list SHALL stay unchanged.

### Requirement 4: Write edges and parallel edge collapse
**User Story:** As a user, I want a role that can both read and write a bucket to show as one step, so that paths stay readable and do not multiply.

#### Acceptance Criteria
1. THE linker SHALL derive `write` edges from an identity to a `data` or `secret` node by the same `allows()` rule as `read` edges, using write probe actions defined only in `parsers/aws/action-classes.ts`. `write` edges to `compute` nodes are NOT derived in this spec.
2. WHEN paths are searched and listed, THE engine SHALL collapse edges with the same `(from, to)` into one Step as defined in `risk-scoring.md` (primary edge, all edges listed, step confidence).
3. THE collapse SHALL NOT change which node sequences are paths: a graph with an extra edge of another kind between an already connected pair SHALL have the same number of paths.
4. WHEN the existing haunted-house scans gain `write` edges, THE `attackPaths` of all three houses SHALL still equal their `expected.json` (the primary kind of a `read` + `write` step is `read`, because kinds tie on weight and sort by code unit).
5. THE parser snapshots SHALL be regenerated once for the new edges; the diff SHALL contain only added `write` edges (and the counts that derive from them).

### Requirement 5: Attack path search
**User Story:** As a user, I want the easiest routes to each crown jewel, ranked, so that I fix the most likely ones first.

#### Acceptance Criteria
1. FOR each crown jewel, THE engine SHALL compute up to k simple paths from `internet` with Yen's k-shortest paths algorithm on the collapsed graph, using Effective Weight. `k` is `ScanOptions.kPathsPerJewel`, a positive integer, default 5 (the default of 3 in `model.ts` SHALL change to 5).
2. A path SHALL be simple (no repeated node). A path MAY pass through another crown jewel. A path SHALL end at its jewel.
3. THE per-jewel lists SHALL be merged and ordered by `rankWeight` ascending, then `nodes.join('>')` in code-unit order, and numbered `P1`, `P2`, ... in that order.
4. EACH path SHALL have `id`, `jewel`, `entryPoint` (the node after `internet`), `nodes`, `edgeKinds` (primary kinds), `steps`, `totalWeight` (sum of stored weights of primary edges), `rankWeight`, `confidence` and `risk`.
5. EACH step SHALL have `from`, `to`, `kind` (primary), `technique` (MITRE ATT&CK id or `OWASP LLM01`, from the primary edge), `weight`, `confidence`, `evidence` (primary edge evidence: file, line, statement), `logged`, and `edges` (all collapsed edges, each with kind, technique, weight, confidence, evidence, logged).
6. A conditional edge SHALL rank harder (Effective Weight = weight + `CONDITIONAL_PENALTY`) while the stored weight stays unchanged. A path SHALL be `conditional` if any of its steps is. Conditional paths SHALL NOT be dropped.
7. A crown jewel with no path SHALL produce no path and no error. A jewel that is itself an entry point SHALL produce the one-step path `internet > jewel`.
8. THE search SHALL treat cycles safely (every returned path is simple) and SHALL finish for a 500-resource graph in under 3 seconds in the browser together with the rest of the scan.
9. Vulnerability findings and Port Findings SHALL NOT change weights, existence or order of paths (they affect only Requirement 6).

### Requirement 6: Risk score
**User Story:** As a user, I want one number per path that I can sort by, with the reasoning visible.

#### Acceptance Criteria
1. EACH path SHALL have `risk = { exposure, exploitability, impact, score }`, with the three factors in 0..1 (rounded to 4 decimals) and `score` an integer 0..100, using exactly the formulas in `risk-scoring.md`.
2. THE formulas SHALL be documented in code comments next to `scoring/risk.ts` with a link to `risk-scoring.md`, and every constant SHALL come from `scoring/constants.ts`.
3. A Vulnerability Finding on any node of the path, and a Port Finding on the entry point node, SHALL raise `exploitability` (never lower it; each finding TYPE raises once, so three admin-port findings raise by 0.3 total; types stack as defined in `risk-scoring.md` and stay below 1; `ALL_PORTS_RAISE` >= `ADMIN_PORT_RAISE`) and SHALL NOT change anything else about the path.
4. A conditional path SHALL have `exploitability` multiplied by `CONDITIONAL_FACTOR`.
5. `impact` SHALL be at least `CROWN_JEWEL_THRESHOLD`, so a pinned node with sensitivity 0 still scores.
6. THE score of the same input SHALL be identical on every run.

### Requirement 7: `scan()` integration
**User Story:** As an app developer, I want one call that returns everything, so that the CLI and the web app need no extra wiring.

#### Acceptance Criteria
1. `scan(input)` SHALL return `entryPoints`, `crownJewels` and `attackPaths` in `ScanResult` (zod schemas exported, no field computed outside the engine).
2. `ScanInput.options.kPathsPerJewel` SHALL be validated as a positive integer; an invalid value SHALL give the same `INVALID_RESOURCE`-style error as other invalid scan input.
3. THE same code SHALL run in Node and in the browser. No `fs`, no `child_process`, nothing imported from `apps/*`.
4. THE public API SHALL export `analyzeAttackPaths(graph, options)`, the result types, `isVulnerabilityFinding` and the scoring constants.
5. THE analysis SHALL NOT mutate its input (the graph is `readonly` plain data).

### Requirement 8: Answer key reproduction (snapshot tests)
**User Story:** As a maintainer, I want the three haunted houses to prove the engine is right.

#### Acceptance Criteria
1. FOR each directory in `fixtures/haunted-houses/*/` (`manor`, `asylum`, `possessed-lab`), THE test SHALL scan `plan.json` and compare `entryPoints` (`node`, `edgeKind`), `crownJewels`, and `attackPaths` (`id`, `nodes`, `edgeKinds`, `totalWeight`) with `expected.json` exactly, including order.
2. THE test SHALL NOT compare `chokePoints` or `minimalFixSet` (the `blast-radius` spec owns them).
3. THE test SHALL discover houses by listing the directory, so a new house is covered with no code change.
4. THE test SHALL also assert that no path of the three houses is `conditional` and that `rankWeight == totalWeight` (so the order in `expected.json` equals the engine order).
5. A failing comparison SHALL print a readable diff of the differing field and path id.
6. `npm run snapshots` SHALL regenerate only the engine-owned fields; a path-free field SHALL stay unchanged. (Regeneration is a review aid, never run in CI.)

### Requirement 9: Property-based tests
**User Story:** As a maintainer, I want properties that hold for any graph, so that the algorithms are trustworthy beyond three houses.

#### Acceptance Criteria
1. WITH fast-check (at least 100 runs, printed seed), THE suite SHALL check on generated graphs:
   - every path starts at `internet`, ends at a crown jewel, has no repeated node, and every hop is an existing edge (each listed edge exists in the graph with that kind, weight and confidence);
   - removing any edge never creates a path (the set of node sequences after removal is a subset of the set before; run with `k` larger than the possible path count so the k limit cannot promote a path);
   - results are deterministic: the same input, a shuffled resource order and a second run give a deep-equal result, ordering included;
   - Yen's output equals brute-force enumeration of all simple paths (same weights, and the same paths when the weight at the cutoff is not tied);
   - marking an edge `conditional` removes no path and changes no node sequence (large `k`);
   - adding a Vulnerability Finding or a Port Finding changes no path and never lowers a score; more open ports never lower a score; `net:all-ports-open` scores at least as high as any single admin port finding;
   - adding an edge of a different kind between an already connected pair adds no path;
   - every factor is in 0..1 and every score is an integer in 0..100.
2. THE generators SHALL produce graphs with cycles, parallel edges of several kinds, conditional edges, unreachable jewels, pinned jewels of any node type, and a jewel that is an entry point.
3. THE property tests SHALL be written so each one maps to a numbered property in `graph-model.md` or `risk-scoring.md`.

### Requirement 10: Documentation and hooks
**User Story:** As a judge or contributor, I want the rules written down.

#### Acceptance Criteria
1. `docs/` SHALL describe the formulas (a short pointer to `risk-scoring.md` is enough).
2. `.kiro/steering/iac-parsing.md` SHALL list the `write` edge derivation and the exposure derivations as implemented (no longer "deferred"), and `iac-parsers/tasks.md` item 15 SHALL be marked as done by this spec.
3. NO Halloween name SHALL appear in engine code or in this feature's tests.
