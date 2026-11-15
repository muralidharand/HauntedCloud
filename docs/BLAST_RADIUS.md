# Blast radius, leak simulation, choke points and the minimal fix set

Engine code: `packages/engine/src/analysis/` (`blast-radius.ts`, `choke-points.ts`, `min-cut.ts`, `fix-cost.ts`). Definitions: `.kiro/steering/graph-model.md`. Fix costs: the "Fix cost rubric" in `.kiro/steering/security-rules.md`. Spec: `.kiro/specs/blast-radius/`.

All numbers below come from a real run on the Asylum fixture (`fixtures/haunted-houses/asylum`).

## Blast radius

`blastRadius(graph, nodeId, { maxHops? })` answers: if an attacker controls this node, what can they reach? It is a breadth-first search over every edge (certain and conditional, any kind) in edge direction. The start node is not listed.

Each reached node has `hops` (fewest edges), `sensitivity`, its type and `via` (the previous node on a fewest-edge route). The result also has `totalSensitivity` (a plain sum, not capped at 1), the reached `crownJewels`, and `truncated` when `maxHops` stopped the search early.

Example: the Asylum function role (`identity:aws_iam_role.fn`) reaches 4 nodes and both crown jewels, total sensitivity 1.8:

| hops | node | via |
| --- | --- | --- |
| 1 | `compute:aws_lambda_function.api` | fn role |
| 1 | `identity:aws_iam_role.admin` | fn role (`pass-role`) |
| 2 | `secret:aws_secretsmanager_secret.db_password` (0.9) | admin role |
| 3 | `data:aws_db_instance.customers` (0.9) | the secret (`credential`) |

## "What if this key leaks?"

`leakSimulation(graph, subjectId, attackPaths?, options?)` is `blastRadius` for an `identity`, a `secret`, or any node with an outgoing `credential` edge (`isLeakSubject`). Any other node is refused with an error that names the id and its type. It adds `reachableFromInternet`, `internetHops` and `onAttackPaths`.

Leaking the Asylum admin role: 4 nodes reached, both crown jewels, the role is 4 hops from the internet and lies on both attack paths (P1, P2).

## Choke points: which fix closes the most paths

`chokePoints(graph, attackPaths, options)` ranks over the attack paths that were listed (`kPathsPerJewel`, default 5 per jewel). Two separate lists:

- **Edges.** The candidate is a *step*: all parallel edges between one node pair, keyed `from>to>primaryKind`, because closing the step removes every parallel edge. A step closes a path when the path passes through that pair.
- **Nodes.** A node closes the paths that pass through it. `internet` and a path's own jewel are never candidates.

Ranking: paths closed (descending), then fix cost (ascending), then the key. Every entry says "closes X of Y paths", its fix cost, the rubric rule that set the cost, the fix text and the reason.

Asylum, 2 paths:

| closes | edge | cost | rule |
| --- | --- | --- | --- |
| 2 of 2 | `fn role > admin role` `pass-role` | 1 | FC-6 narrow `iam:PassRole` |
| 2 of 2 | `function URL > function` `invoke` | 3 | FC-9 detach the backend |
| 2 of 2 | `admin role > db password secret` `read` | 3 | FC-5 restrict an admin-equivalent role |
| 2 of 2 | `internet > function URL` `invoke` | 3 | FC-13 put authentication in front |
| 2 of 2 | `function > fn role` `runs-as` | 4 | FC-1 replace the role |

`scan()` returns every edge that closes at least `min(2, number of paths)` paths (the rule of the answer keys) and the top 5 nodes. Other sizes: call `chokePoints` yourself.

## Fix cost

`estimateFixCost` follows an ordered rule list (FC-1 to FC-15). Each rule describes the fix that removes the edge and why it sits at its level of the 1 to 5 scale. The first matching rule wins and its id is returned, so the reason is visible. A step costs the most expensive of its edges. The list lives only in `fix-cost.ts`, and a test keeps it equal to the table in `security-rules.md`.

Two facts come from the parser as node findings: `iam:admin-equivalent` (an identity that is allowed `*` or `iam:*` on `*` with a certain verdict) and `net:service-port-open` (a world-open rule that covers a non-admin port). Attached managed policies count: customer managed policies of the plan, and ten AWS managed policies named by ARN (for example `AdministratorAccess`) from the bundled table. An AWS managed policy that is not in the table gives a warning and the finding `unknown:managed-policy`, never "no permissions".

## Minimal fix set: the cheapest way to leave no route

Choke points count on the listed paths. `minimalFixSet(graph, { pins, requiredAccess })` does not: it looks at the whole graph and finds the cheapest set of steps whose removal leaves **no route at all** from `internet` to any crown jewel.

- It is a minimum cut. Source `internet`, a virtual sink joined to every crown jewel, one arc per step with capacity equal to its fix cost, solved with max-flow (Dinic). The max-flow value equals the cost of the cut.
- Among cuts of equal cost, the one with the fewest steps wins, then the smallest sorted `from>to>kind` list. Capacities are scaled to `cost * M + 1` so one flow run gives the first two; a short greedy pass over the saturated steps gives the third.
- **Required access.** A step that holds an edge listed in `requiredAccess` is never cut. When every cut would remove required access, the result is the cheapest cut anyway, with `removesRequiredAccess: true`.

The Asylum needs one step: `fn role > admin role` (`pass-role`), cost 1. The Possessed Lab has no single shared edge: its fix set is three steps (`internet > ci_deploy`, `agent_tools > customer_data`, `lb > ecs service`), total cost 5. The two cheaper reads of the ECS task role (1 + 1) would be cheaper than `lb > ecs service` (3), so the house declares them as required access, because the workload needs them.

## Performance

On a dense synthetic 500-node graph with 10 jewels: attack paths about 0.35 s, choke points about 6 ms, minimal fix set about 0.33 s, one `blastRadius` call about 2 ms.
