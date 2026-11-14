# Attack paths and risk score

What the engine returns from `scan()`: `entryPoints`, `crownJewels` and `attackPaths`. The definitions, constants and formulas are in one place: `.kiro/steering/risk-scoring.md` (values) and `.kiro/steering/graph-model.md` (vocabulary). The code is `packages/engine/src/analysis/` and `packages/engine/src/scoring/`.

## In one page

1. **Entry point**: any node with an incoming edge from `internet`, of any kind.
2. **Crown jewel**: a `data` or `secret` node with sensitivity at least 0.7, or a pinned node (`ScanInput.crownJewelPins`). A `prod` / `production` tag is worth 0.5 and never makes a jewel on its own; `pii`, `customer` and `secret` are worth 0.9.
3. **Attack path**: a simple path from `internet` to a crown jewel. Yen's k-shortest paths, k per jewel (default 5, `options.kPathsPerJewel`).
4. **Ranking**: edges between one node pair collapse into one step (primary edge = lowest effective weight, then kind). A conditional edge ranks one harder (`weight + 1`); stored weights never change. A path is `conditional` when any step is, and conditional paths are never dropped.
5. **Every step** has the technique (MITRE ATT&CK id, or `OWASP LLM01`) and the evidence (file, line, statement) of its primary edge, and lists every collapsed edge.
6. **Risk score** (0 to 100) = round(100 x exposure x exploitability x impact), each factor 0 to 1:
   - exposure: the entry node's `exposure`, treated as 1 when unset (its internet edge proves it);
   - exploitability: `ease` from the mean effective step weight (weight 1 = 1.0, weight 10 = 0), raised once per finding type (vulnerability 0.5, admin port 0.3, all ports 0.4), multiplied by 0.8 for a conditional path;
   - impact: the jewel's sensitivity, at least 0.7.

Findings (`vuln:<advisory>`, `net:admin-port-open:<port>`, `net:all-ports-open`) only raise exploitability. They never change an edge, a weight, which paths exist, or their order.

## Where each rule is tested

| Rule | Test |
| --- | --- |
| The three haunted houses equal their `expected.json` (entry points, crown jewels, paths) | `test/analysis/houses-paths.test.ts` |
| Yen equals brute force; determinism | `test/analysis/k-shortest.test.ts`, `test/properties/attack-paths.properties.test.ts` |
| Risk values (90, 80, 82, 89 and the finding raises) | `test/analysis/attack-paths.test.ts` |
| Exposure derivations (security groups, RDS, S3) | `test/parsers/exposure.test.ts` |
| `write` edges | `test/parsers/write-edges.test.ts` |

## Regenerating the answer keys

`npm run snapshots` rewrites only `entryPoints`, `crownJewels` and `attackPaths` in each `fixtures/haunted-houses/<house>/expected.json`. `npm run snapshots --workspace packages/engine -- --check` writes nothing and exits 1 if a key differs (the root `npm run snapshots` does not forward `--check`). It is a review aid, not part of CI: read the git diff afterwards, because the keys are the contract the engine is tested against.
