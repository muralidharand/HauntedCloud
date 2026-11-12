# Requirements Document

## Introduction

The `security-graph` feature is the core data model and graph builder of HauntedCloud's security engine (`packages/engine`). It defines the shared vocabulary (node types, edge kinds, field names) from `.kiro/steering/graph-model.md`, validates it with zod, and turns normalized resources (produced by parsers in a later spec) into a deterministic graphology directed graph with a single virtual `internet` node. The graph serializes losslessly to JSON for the web app and snapshot tests.

Scope: types, zod schemas, `GraphBuilder`, deterministic IDs and ordering, JSON serialization, and a small in-code example graph for tests.

Non-goals: parsing Terraform/CloudFormation/IAM, any analysis algorithm (entry points, attack paths, blast radius, choke points, scoring), any UI.

Constraints: code in `packages/engine/src` runs in the browser and Node, so it uses no Node-only APIs (`fs`, `child_process`, etc.). The engine imports nothing from `apps/*`. Engine code uses plain security terms, with no Halloween names.

## Glossary

- **Engine**: the `packages/engine` package.
- **Node**: a graph vertex with one of the types in the Node Type Vocabulary.
- **Edge**: a directed graph relationship with one of the kinds in the Edge Kind Vocabulary. The attacker at `from` can reach `to`.
- **Evidence**: `{ file, line, statement }` recording where in the source an edge was derived.
- **SourceRef**: `{ file, line }` recording where a node was defined.
- **NormalizedResource**: parser-neutral description of one cloud resource and the relationships it declares, consumed by the GraphBuilder.
- **GraphBuilder**: the component that converts NormalizedResources into a SecurityGraph.
- **SecurityGraph**: the plain-data representation of nodes and edges (the serializable form), backed at runtime by a graphology directed graph.
- **ScanInput**: the input to `scan`, holding the resources or files to analyze.
- **ScanResult**: the output of `scan`, holding the SecurityGraph and scan metadata.
- **Node Type Vocabulary**: `internet`, `entry`, `compute`, `identity`, `policy`, `data`, `secret`, `ai`, `logging`.
- **Edge Kind Vocabulary**: `network`, `runs-as`, `assume`, `pass-role`, `escalate`, `read`, `write`, `invoke`, `credential`, `prompt`.
- **Canonical JSON**: the JSON form of a SecurityGraph with a fixed key order and sorted nodes and edges.

## Requirements

### Requirement 1: Node model and schema

**User Story:** As an engine developer, I want a typed and validated Node definition, so that every module shares the same vocabulary.

#### Acceptance Criteria

1. THE Engine SHALL define a `NodeType` union containing exactly the Node Type Vocabulary.
2. THE Engine SHALL define a `Node` type with exactly the fields `id`, `type`, `subtype`, `name`, `source` (`{ file, line }`), `tags`, `exposure`, `sensitivity` and `findings`.
3. THE Engine SHALL provide a zod schema `NodeSchema` whose inferred type is identical to the `Node` type.
4. WHEN a value has `exposure` or `sensitivity` outside the range 0 to 1 inclusive, THE `NodeSchema` SHALL reject it.
5. WHEN a value has a `type` outside the Node Type Vocabulary, THE `NodeSchema` SHALL reject it.
6. THE `NodeSchema` SHALL require `tags` to be a record of string keys to string values and `findings` to be an array of strings.

### Requirement 2: Edge and Evidence model and schema

**User Story:** As an engine developer, I want typed and validated Edge and Evidence definitions, so that later analyses can rely on well-formed edges.

#### Acceptance Criteria

1. THE Engine SHALL define an `EdgeKind` union containing exactly the Edge Kind Vocabulary.
2. THE Engine SHALL define an `Evidence` type with exactly the fields `file`, `line` and `statement`.
3. THE Engine SHALL define an `Edge` type with exactly the fields `from`, `to`, `kind`, `technique`, `weight`, `confidence`, `evidence` and `logged`.
4. THE Engine SHALL provide zod schemas `EvidenceSchema` and `EdgeSchema` whose inferred types are identical to the `Evidence` and `Edge` types.
5. WHEN an Edge has a `weight` that is not a finite number greater than 0, THE `EdgeSchema` SHALL reject it.
6. WHERE a `weight` is provided, THE `EdgeSchema` SHALL accept values up to 10 and reject values above 10.
7. THE `EdgeSchema` SHALL accept `logged` values of `true`, `false` or `null` only.
8. WHEN an Edge has a `kind` outside the Edge Kind Vocabulary, THE `EdgeSchema` SHALL reject it.
9. THE Engine SHALL provide a default MITRE ATT&CK technique for each Edge kind, as listed in `graph-model.md`, and use it when a resource does not specify a `technique`.
10. WHERE an Edge kind is `prompt`, THE default `technique` SHALL be the string `OWASP LLM01`.
11. THE `EdgeSchema` SHALL define `confidence` as `'certain' | 'conditional'` with default `'certain'`, so that JSON written before this field existed still parses, and SHALL reject any other value.
12. THE `confidence` field SHALL mean: `certain` when the source proves the edge exists, `conditional` when it exists only if a condition the engine cannot evaluate holds (see `graph-model.md`). It SHALL NOT affect `weight`.

> Change note: criteria 2.3 (field list), 2.11, 2.12, 5.1, 5.5, 5.9, 7.1, 9.6 were amended for `confidence`. The code change was task 1 of the `iac-parsers` spec and is implemented in `model.ts`, `edges/common.ts`, `builder.ts` and `serialize.ts`. `GRAPH_VERSION` stays 1 because the new field has a default and old files remain valid.

### Requirement 2A: Default edge weights

**User Story:** As a rule author, I want one table of per-kind default weights that I can override per edge, so that path ranking reflects attacker difficulty and not just hop count.

#### Acceptance Criteria

1. THE Engine SHALL define the default weight table in exactly one module, `packages/engine/src/graph/weights.ts`, with these values: `network` 1, `credential` 1, `read` 1, `write` 1, `runs-as` 2, `assume` 2, `invoke` 2, `pass-role` 3, `escalate` 3, `prompt` 3.
2. THE weight table SHALL be typed so that a missing Edge kind is a compile-time error.
3. THE Engine SHALL provide `runsAsWeight(imds)` returning 1 for IMDSv1 enabled, 3 for IMDSv2 required, and 2 when IMDS configuration is unknown.
4. WHEN a relationship omits `weight`, THE GraphBuilder SHALL use the default for its Edge kind from the weight table.
5. WHEN a relationship provides `weight`, THE GraphBuilder SHALL use it in place of the default, provided it is a finite number greater than 0 and at most 10.
6. IF a relationship provides a `weight` that is not greater than 0, not finite, or above 10, THEN THE GraphBuilder SHALL reject it with an error naming the resource and the relationship.
7. THE Engine SHALL not hard-code edge weights anywhere outside `weights.ts`.
8. THE `weights.ts` table SHALL match the table in `.kiro/steering/graph-model.md`, and a unit test SHALL assert every value.

### Requirement 3: SecurityGraph, ScanInput and ScanResult

**User Story:** As a developer of the CLI and web app, I want a single serializable graph type and defined scan input and output types, so that all layers exchange the same data.

#### Acceptance Criteria

1. THE Engine SHALL define a `SecurityGraph` type holding a `version` number, an array of `nodes` and an array of `edges`.
2. THE Engine SHALL provide a zod schema `SecurityGraphSchema` for `SecurityGraph`.
3. THE Engine SHALL define `ScanInput` with the fields `resources` (array of NormalizedResources), `crownJewelPins` (array of node IDs or resource addresses, default empty), `requiredAccess` (array of `{ from, to, kind }`, where `from` and `to` are node IDs or resource addresses, and `kind` is an Edge kind, default empty) and `options` (object, default empty).
4. THE `options` object SHALL include an optional `kPathsPerJewel` (positive integer, default 3), and SHALL accept further optional keys added by later specs.
5. THE Engine SHALL resolve each `crownJewelPins` entry and each `requiredAccess` endpoint to a node ID before validation: a value that equals a node ID is used as is, otherwise a value that equals a resource address resolves to that resource's node ID.
6. IF a value matches both a node ID and a resource address of a different node, THEN THE Engine SHALL treat it as the node ID. A node ID always starts with a node type and a colon (or is `internet`), and the design SHALL state how addresses that look like node IDs are handled.
7. WHEN a `crownJewelPins` entry resolves to no node, THE Engine SHALL reject the input with an error naming the entry.
8. WHEN a `requiredAccess` endpoint resolves to no node, or its `kind` is outside the Edge Kind Vocabulary, THE Engine SHALL reject the input with an error naming the entry.
9. THE Engine SHALL define `ScanResult` holding the `graph` (SecurityGraph), the resolved `crownJewelPins` and `requiredAccess` (as node IDs, sorted and de-duplicated), and `meta` (graph version, node count, edge count, `warnings`).
10. THE Engine SHALL pass the resolved `crownJewelPins` and `requiredAccess` through to `ScanResult`; interpreting them belongs to later specs.
11. THE Engine SHALL provide zod schemas `ScanInputSchema` and `ScanResultSchema`.
12. THE Engine SHALL export the types and schemas from `packages/engine/src/graph/model.ts` and re-export them through `packages/engine/src/index.ts`.
13. THE `ScanResult` type SHALL be extensible by later specs without breaking existing fields (analysis outputs are added as new optional fields).

### Requirement 4: Virtual internet node

**User Story:** As an analyst, I want exactly one virtual internet node in every graph, so that all external attacks have a single source.

#### Acceptance Criteria

1. WHEN the GraphBuilder builds a graph, THE GraphBuilder SHALL add exactly one node of type `internet` with the fixed ID `internet`.
2. THE internet node SHALL have `exposure` 1, `sensitivity` 0, empty `tags` and empty `findings`.
3. WHEN the input contains zero resources, THE GraphBuilder SHALL return a graph containing only the internet node.
4. IF an input resource declares a node with type `internet` or ID `internet`, THEN THE GraphBuilder SHALL reject it with a descriptive error.

### Requirement 5: GraphBuilder

**User Story:** As a parser author, I want to hand normalized resources to a builder and receive a graph, so that I do not need to know graph internals.

#### Acceptance Criteria

1. THE Engine SHALL define a `NormalizedResource` type holding a stable resource address, a Node type, a subtype, a name, a source reference, optional tags, optional exposure and sensitivity, optional findings, a list of declared relationships (target address, Edge kind, optional technique, optional weight, optional `confidence`, evidence, optional `logged`), and an optional `fromInternet` list of inbound relationships from the `internet` node (Edge kind, optional technique, optional weight, optional `confidence`, evidence, optional `logged`).
2. THE Engine SHALL provide a `GraphBuilder` that accepts an array of NormalizedResources and returns a graphology directed graph together with the matching SecurityGraph.
3. WHEN a resource is added, THE GraphBuilder SHALL create one graphology node whose attributes are the Node fields.
4. WHEN a relationship is added, THE GraphBuilder SHALL create one graphology edge from the declaring resource's node to the target node, with the Edge fields as attributes.
5. WHEN a field is omitted on a resource, THE GraphBuilder SHALL apply defaults: `exposure` 0, `sensitivity` 0, `tags` `{}`, `findings` `[]`, `logged` `null`, `confidence` `'certain'`, and `weight` from the weight table (Requirement 2A).
6. THE GraphBuilder SHALL validate every produced Node and Edge against `NodeSchema` and `EdgeSchema`.
7. IF two resources share the same address, THEN THE GraphBuilder SHALL reject the input with an error naming the duplicate address.
8. IF a relationship targets an address that no resource defines, THEN THE GraphBuilder SHALL behave as specified by the build mode in Requirement 5B.
9. WHEN two relationships share the same `from`, `to` and `kind`, THE GraphBuilder SHALL keep a single Edge and use the lowest `weight` of the duplicates, and SHALL set its `confidence` to `certain` if any duplicate is `certain`, else `conditional`; the result SHALL not depend on input order.
10. THE GraphBuilder SHALL support a `link(from, to, ...)` operation so that resource relationships can be added in either direction of declaration.
11. THE GraphBuilder SHALL accept `sensitivity` (0..1, default 0) on resources of every Node type.
12. WHERE a resource declares an inbound relationship from the internet (`fromInternet`), THE GraphBuilder SHALL create an Edge from the `internet` node to that resource's node; this is the only way the internet node gets outgoing edges.
13. IF a resource address starts with a Node type followed by a colon (for example `data:`), THEN THE GraphBuilder SHALL reject it with an `INVALID_RESOURCE` error, so that node IDs and addresses can never be confused.
14. THE GraphBuilder SHALL use no Node-only APIs and import nothing from `apps/*`.

### Requirement 5B: Strict and lenient build modes

**User Story:** As a user scanning real infrastructure, I want a scan to survive references to resources the parsers could not resolve, while tests and fixtures stay strict.

#### Acceptance Criteria

1. THE GraphBuilder SHALL accept a `strict` build option, defaulting to `true` for `buildGraph`, `GraphBuilder.build` and tests.
2. THE `scan()` function SHALL build with `strict: false`.
3. WHILE `strict` is `true`, WHEN a relationship targets an address that no resource defines, THE GraphBuilder SHALL reject the input with a `MISSING_TARGET` error naming the source resource and the missing target.
4. WHILE `strict` is `false`, WHEN a relationship targets an address that no resource defines, THE GraphBuilder SHALL skip that relationship and record a warning `{ code: 'MISSING_TARGET', address, message }`, where `address` is the declaring resource's address.
5. THE GraphBuilder SHALL return the warnings in `BuildResult.warnings`, sorted by `code`, then `address`, then `message`, and `scan()` SHALL return them in `ScanResult.meta.warnings`.
6. THE GraphBuilder SHALL treat duplicate addresses and invalid weights as errors in both modes.
7. WHILE `strict` is `false`, WHEN a pin or `requiredAccess` entry resolves to no node, THE GraphBuilder SHALL still reject the input, because these are explicit user input.
8. THE warnings SHALL be deterministic: the same input gives the same warnings in the same order, regardless of resource order.
9. WHEN `strict` is `false` and no relationship is skipped, THE GraphBuilder SHALL produce exactly the same graph as `strict: true`.

### Requirement 5A: Pluggable resource sources

**User Story:** As a maintainer, I want resource sources behind one interface, so that adding a new input format never changes the GraphBuilder.

#### Acceptance Criteria

1. THE Engine SHALL define a `ResourceSource` interface with an `id` (such as `terraform-plan`, `terraform-hcl`, `cloudformation`, `iam-json`, `aws-live`), and a `load(input)` method returning `{ resources: NormalizedResource[], errors: SourceError[] }`.
2. THE `ResourceSource` interface SHALL be synchronous or asynchronous (return value or promise) so that a future `aws-live` source can fetch data.
3. THE `ResourceSource` interface SHALL use no Node-only types, since file reading happens in the CLI or web layer and its contents are passed in as strings or parsed objects.
4. THE GraphBuilder SHALL depend only on `NormalizedResource` and SHALL NOT import any `ResourceSource` implementation.
5. THE `ResourceSource` contract SHALL require resource addresses to be unique across all sources used in one scan. WHEN addresses could collide (for example two stacks or two sources describing the same resource names), THE source SHALL prefix its addresses with a stack or source label, such as `prod/aws_s3_bucket.logs`.
6. THE Engine SHALL provide `mergeSources(results)` that concatenates the resources of several sources, in input order, and reports every address collision as a `SourceError` naming the address and the colliding sources.
7. THE `mergeSources` function SHALL never silently drop a resource: every input resource appears in the output, including colliding ones, so that the GraphBuilder rejects the collision with `DUPLICATE_ADDRESS`.
8. THE Engine SHALL NOT implement any concrete source in this spec, apart from a trivial in-memory source used by tests and the example graph.
9. WHERE a source is the future `aws-live` source, THE interface SHALL not require or permit write permissions (see `safety.md`).

### Requirement 6: Deterministic IDs and ordering

**User Story:** As a maintainer, I want the same input to always produce the same graph, so that snapshots and tests are stable.

#### Acceptance Criteria

1. THE Engine SHALL derive each Node ID from the resource's type and address only, using a pure function with no randomness, timestamps or counters.
2. WHEN two resources have different addresses, THE Engine SHALL produce different Node IDs.
3. THE Node ID format SHALL be `<type>:<address>` for all nodes except `internet`, which uses the fixed ID `internet`.
4. WHEN the same set of resources is supplied in any order, THE GraphBuilder SHALL produce an identical SecurityGraph.
5. THE SecurityGraph SHALL list nodes sorted by `id` using code-unit (locale-independent) string comparison.
6. THE SecurityGraph SHALL list edges sorted by `from`, then `to`, then `kind`, using code-unit string comparison.
7. THE Engine SHALL normalize `tags` key order and `findings` order (sorted, duplicates removed) so that equal inputs give equal output.
8. THE graphology graph SHALL be populated in the same sorted order as the SecurityGraph, so that iteration order is stable.

### Requirement 7: JSON serialization

**User Story:** As a web app developer, I want to serialize and restore graphs as JSON, so that I can pass graphs between layers and store snapshots.

#### Acceptance Criteria

1. THE Engine SHALL provide `serializeGraph` that returns Canonical JSON for a SecurityGraph, with Edge keys in the fixed order `from`, `to`, `kind`, `technique`, `weight`, `confidence`, `evidence`, `logged`, and `confidence` always written.
2. THE Engine SHALL provide `deserializeGraph` that parses a JSON string, validates it with `SecurityGraphSchema` and returns a SecurityGraph.
3. THE Engine SHALL provide a function converting a SecurityGraph to a graphology directed graph and a function converting a graphology graph back to a SecurityGraph.
4. FOR ALL valid SecurityGraphs, `deserializeGraph(serializeGraph(g))` SHALL equal `g` (lossless round-trip).
5. FOR ALL valid SecurityGraphs, `serializeGraph` of the round-tripped graph SHALL be byte-identical to the original JSON.
6. IF the JSON is malformed or fails schema validation, THEN `deserializeGraph` SHALL throw an error that includes the failing path and reason.
7. IF the JSON contains an edge whose `from` or `to` is not a node ID in the graph, THEN `deserializeGraph` SHALL reject it.
8. IF the JSON `version` is unsupported, THEN `deserializeGraph` SHALL throw an error that names the version.
9. THE serialization SHALL not depend on Node-only APIs.

### Requirement 8: Example graph

**User Story:** As a test author, I want a small known graph in code, so that tests and later specs have a shared baseline.

#### Acceptance Criteria

1. THE Engine SHALL export `exampleResources` and `buildExampleGraph()` representing: internet → load balancer (`entry`) → EC2 instance (`compute`) → IAM role (`identity`) → S3 bucket (`data`).
2. THE example SHALL use edges `network` (internet → load balancer), `network` (load balancer → EC2), `runs-as` (EC2 → role) and `read` (role → S3 bucket).
3. THE example S3 bucket SHALL have `sensitivity` of at least 0.7.
4. THE example edges SHALL use the default weights from the weight table, except that the `runs-as` edge SHALL use `runsAsWeight` with IMDSv1 enabled (weight 1).
5. THE example SHALL use obviously fake names and a fixture file path, and contain no real secrets.
6. THE example SHALL build without errors and its output SHALL pass `SecurityGraphSchema`.

### Requirement 9: Property-based and unit tests

**User Story:** As a maintainer, I want automated tests that prove the graph is deterministic and well formed, so that later analyses can trust it.

#### Acceptance Criteria

1. THE Engine SHALL include fast-check generators for valid NormalizedResources, with unique addresses and relationships that target existing addresses.
2. THE test suite SHALL include a determinism property: building the same input twice, and building a full permutation of the same resources (every resource present exactly once, with relationships also shuffled within each resource), yields identical Canonical JSON. A subset of the resources SHALL NOT be used for this property.
3. THE test suite SHALL include an endpoint property: for every Edge in a built graph, `from` and `to` are IDs of existing nodes.
4. THE test suite SHALL include a round-trip property: `deserializeGraph(serializeGraph(g))` equals `g` and re-serializes identically.
5. THE test suite SHALL include a single-internet property: every built graph contains exactly one `internet` node.
6. THE test suite SHALL include unit tests for each schema rejection case in Requirements 1, 2 (including `confidence`) and 7, the duplicate-merge confidence rule in 5.9, each builder error case in Requirements 4 and 5, both build modes in Requirement 5B (including warnings and their order), pin and `requiredAccess` resolution in Requirement 3, `mergeSources` collisions in Requirement 5A, and the example graph in Requirement 8.
7. THE tests SHALL run with Vitest via `npm run test:engine`.
8. THE test suite SHALL run property tests with at least 100 runs each.

### Requirement 10: Package setup and public API

**User Story:** As an app developer, I want a stable public entry point, so that apps depend only on `@hauntedcloud/engine`.

#### Acceptance Criteria

1. THE Engine SHALL be an npm workspace package named `@hauntedcloud/engine` with TypeScript `strict: true`.
2. THE Engine SHALL declare `graphology`, `zod`, and `fast-check` and `vitest` (dev) as dependencies with pinned versions.
3. THE Engine SHALL expose the public API (types, schemas, `GraphBuilder`, serialization functions, example graph) only through `packages/engine/src/index.ts`.
4. THE source layout SHALL follow `structure.md`: model in `src/graph/model.ts`, builder in `src/graph/builder.ts`, and edge helpers in `src/graph/edges/`.
5. THE Engine SHALL contain no references to Halloween names in code.
