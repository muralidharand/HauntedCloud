---
inclusion: fileMatch
fileMatchPattern: ["fixtures/haunted-houses/**", "packages/engine/test/**"]
---

# Haunted houses: fixture and answer key rules

Schema (single source of truth for the shape of `expected.json`):

#[[file:fixtures/haunted-houses/expected.schema.json]]

Vocabulary, node IDs and the entry point definition come from `graph-model.md`. This file adds only what JSON Schema cannot express.

## Files per house
`main.tf`, `plan.json`, `expected.json`, `README.md` under `fixtures/haunted-houses/<house>/`. Houses: `manor` (easy), `asylum` (medium), `possessed-lab` (hard). `main.tf` and `README.md` start with `INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY`. Never run `terraform apply` on them.

## Node references
- Every node reference in `expected.json` is a security-graph node ID: `<type>:<address>` (for example `identity:aws_iam_role.web`) or `internet`.
- `<address>` is the Terraform resource address and must exist in `main.tf` and `plan.json`.
- Attack paths are full node-ID sequences starting at `internet`, ending at a crown jewel, with no repeated node. A path may pass through another crown jewel on its way.
- Halloween names never appear in `expected.json`.

## Entry points
Any node with an incoming edge from `internet`, of any kind. `entryPoints` records the node and the edge kind. Non-network exposure keeps its real kind: Lambda function URL = `invoke`, GitHub OIDC trust with a wildcard `sub` = `assume` on the CI role, public chatbot = `prompt`.

## Ordering (so diffs are stable)
- All string comparison is by code unit, never `localeCompare`.
- `entryPoints` sorted by node ID; `crownJewels` sorted.
- `attackPaths` sorted by `totalWeight` ascending, then `nodes.join('>')`. IDs are `P1`, `P2`, ... in that order.
- `chokePoints` sorted by `closesPaths.length` descending, then `fixCost` ascending, then `from>to>kind`.
- `minimalFixSet` sorted by `from>to>kind`.
- 2-space indentation, trailing newline, no timestamps.

## Choke points and the minimal fix set
- An edge "closes" a path when the path uses that edge.
- `chokePoints` lists every edge that closes at least `min(2, number of paths)` paths. A house with one path therefore lists all its edges.
- `minimalFixSet` is the cheapest set of edges whose removal leaves NO route from `internet` to any crown jewel (a minimum-cost edge cut over the whole graph, not only over the listed paths). Parallel edges between one node pair form one step costed at the max of its kinds. Among cuts of equal total `fixCost`, the one with fewest edges wins, then the lexicographically smallest sorted `from>to>kind` list. For a house whose listed paths are all of its paths, this equals the cheapest set that hits every listed path.
- `requiredAccess` (optional in the key, same shape as `ScanInput.requiredAccess`: `from`, `to`, `kind`): access the house's workloads legitimately need. The scan of a house passes it to `scan()`, and the fix set never cuts a step that holds one of these edges. A house declares it only when the cheapest cut would otherwise remove access the story says is needed (today: the Possessed Lab ECS task role reading its own orders table and partner keys secret). Required access never changes `chokePoints`, `entryPoints`, `crownJewels` or `attackPaths`.
- `fixCost` follows the shared scale in `security-rules.md` (section "Fix cost"):

#[[file:.kiro/steering/security-rules.md]]
- A single-chain house lists every edge that closes all of its paths (for example the Asylum lists all four edges that close all 3 paths), ranked by `fixCost`.
- Choke points are edges only. A node choke point is expressed by listing its incident edges.

## Detection coverage per path
Each attack path in a key also records what the logging in the house would see (`detection-coverage.md`; the verified mapping table and the `false` versus `null` rule are defined there):
- `logged`: an array aligned with `edgeKinds` (same length). One value per step: `true` (recorded), `false` (provably not recorded) or `null` (unknown). A step with parallel edges (for example `read` and `write` on one bucket) takes the least-logged value of its edges: `false` if any is `false`, else `null` if any is `null`, else `true`.
- `stealth`: silent steps (`false`) divided by all steps, rounded to 2 decimals. Unknown steps are not silent.
- `label`: `"silent end to end"` when every step is `false`; `"visibility unknown"` when at least one step is `null` and none is `true`; `"partly visible"` when at least one step is `true` and at least one is not; otherwise `null` (every step `true`, which no house has).
- These values are derived BY HAND from the house `main.tf` and the verified mapping table, never copied from engine output. If the result disagrees with the engine, the disagreement is reported to the user; the key is not edited to match the engine and no rule is tuned to match the key (`no-rules-tuned-to-answer-keys`).
- The values are read-only facts about the plan: they never change `nodes`, `edgeKinds`, `totalWeight`, choke points or the minimal fix set.

## Path weights
`totalWeight` is the sum of the default edge weights in `graph-model.md` (IMDSv1 `runs-as` = 1). The fixtures use no weight overrides. Vulnerability evidence (such as a known-vulnerable image) is a finding on the compute node, never a weight.

## Fake values
- Keys look like `AKIAEXAMPLEHAUNTED01` (matches the allowlist in `scripts/secret-scan.mjs`).
- Passwords and secret values start with `EXAMPLE-` and are never used elsewhere.
- Tags that would trigger the sensitivity tag rule (`pii`, `customer`, `secret`) appear only on resources meant to be sensitive.
- Account ID `123456789012`; names contain `example`.
- Container images are recorded as name and version only, for example `example-registry/legacy-webapp:1.0.0`. No pull, no exploit code.

## plan.json provenance
`plan.json` is generated by real Terraform, offline, never applied (`npm run fixtures:plan`). It is hand-written only for a resource that cannot plan offline, and that is stated in the house README.

## Checks that do not need the engine (fixture consistency test)
Schema validation; address sets equal across `main.tf`, `plan.json`; every address in the key exists; path invariants (starts at `internet`, ends at a listed crown jewel, simple, `edgeKinds.length == nodes.length - 1`); ordering; `closesPaths` recomputed from the paths; `chokePoints` membership rule; `minimalFixSet` closes all listed paths and has the minimum total `fixCost` (brute force over the edges of the listed paths; then fewest edges, then sorted keys); README counts equal key counts; per path, `logged.length == edgeKinds.length`, `stealth` equals the silent count over the step count (2 decimals) and `label` follows the rule above.

## Decoy suggestions per house (lantern-traps)
A key may carry an OPTIONAL top-level `decoySuggestions` array (absent in houses that need none: the Manor and the Asylum leave no residual step). Values and rules are in `decoys.md`; they are derived BY HAND from `main.tf` and the verified mapping, never from engine output. Each entry: `step` (`from|to` of the residual step), `kind`, `holder` (node id), `name` (the suggested tempting name), `decoyNode`, `status` (`ready`), `paths[]` (one entry per listed path that contains the holder: `id`, `decoyRoute` (node ids, first `internet`, last the decoy, the one before it the holder), `loggedRoute` (aligned with the route's steps), `before` and `after` as `{ firstLoggedStep, firstAlertedStep }`). Checks that need no engine (fixture consistency test): the route shape above, `loggedRoute.length == decoyRoute.length - 1`, the last `loggedRoute` value is `true`, `after.firstLoggedStep` is the smaller non-null of `before.firstLoggedStep` and the first `true` index of `loggedRoute`, `after.firstAlertedStep` equals the last route index, `before` equals the values read from the named path's `logged` list in the same key (`firstAlertedStep` before is `null` in a house without GuardDuty), and the path ids exist. The key never changes `nodes`, `edgeKinds`, `totalWeight`, choke points, the minimal fix set or any `logged`, `stealth` or `label`. Schema change (`expected.schema.json`: the optional `decoySuggestions` definition) is the first fixture task of the spec, before the key.
