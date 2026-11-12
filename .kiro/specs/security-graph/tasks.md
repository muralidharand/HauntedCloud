# Implementation Plan

Tasks are small and ordered. Commit after each top-level task. Requirement numbers refer to `requirements.md`; "R5B" means Requirement 5B.

- [x] 1. Set up the `@hauntedcloud/engine` package
  - Create `packages/engine/package.json` (name `@hauntedcloud/engine`, `"type": "module"`, scripts `test`, `test:rules`, `lint`), `tsconfig.json` (`strict: true`, ES2022, Bundler resolution, no Node types in `src`), `vitest.config.ts` and an eslint config
  - Install `graphology`, `zod`, and dev dependencies `fast-check`, `vitest`, `typescript`, `eslint` with exact pinned versions
  - Add an empty `src/index.ts` and one smoke test so `npm run test:engine` passes from the repo root
  - _Requirements: 10.1, 10.2, 9.7_

- [x] 2. Update steering rules (already applied, verify only)
  - Confirm `.kiro/steering/graph-model.md` contains the default weight table, the sensitivity rule and the unknown-line rule (0 = unknown)
  - _Requirements: 2A.8, 1.2, 2.2_

- [x] 3. Implement the model and schemas (`src/graph/model.ts`)
  - [x] 3.1 Add `NODE_TYPES`, `EDGE_KINDS`, `SourceRefSchema`, `EvidenceSchema` (lines `.min(0)`), `NodeSchema`, `EdgeSchema` and inferred types
    - Weight is finite, greater than 0 and at most 10; `logged` is boolean or null; objects are `.strict()`
    - _Requirements: 1.1–1.6, 2.1–2.8_
  - [x] 3.2 Add `NormalizedRelationshipSchema`, `InboundRelationshipSchema`, `NormalizedResourceSchema` (with `fromInternet`; type excludes `internet`)
    - _Requirements: 5.1, 5.12, 4.4_
  - [x] 3.3 Add `SecurityGraphSchema`, `RequiredAccessSchema`, `ScanOptionsSchema`, `ScanInputSchema`, `BuildWarningSchema`, `ScanMetaSchema`, `ScanResultSchema`
    - _Requirements: 3.1–3.4, 3.9, 3.11, 5B.5_
  - [x] 3.4 Unit tests for every schema rejection case (exposure and sensitivity out of range, unknown type or kind, bad weight values including `NaN`, `0`, negative and above 10, wrong `logged`, extra keys, `internet` resource)
    - _Requirements: 1.4, 1.5, 2.5–2.8, 9.6_

- [x] 4. Implement weights and techniques
  - [x] 4.1 Create `src/graph/weights.ts` with `DEFAULT_EDGE_WEIGHTS` (typed `Record<EdgeKind, number>`), `defaultWeight` and `runsAsWeight` (v1 = 1, v2-required = 3, unknown = 2)
    - _Requirements: 2A.1–2A.3, 2A.7_
  - [x] 4.2 Create `src/graph/techniques.ts` with `DEFAULT_TECHNIQUES` (including `OWASP LLM01` for `prompt`)
    - _Requirements: 2.9, 2.10_
  - [x] 4.3 Unit test that asserts every weight and technique literally against the steering table
    - _Requirements: 2A.8_

- [x] 5. Implement IDs, errors and edge helpers
  - [x] 5.1 Create `src/graph/ids.ts` with `INTERNET_ID`, `nodeId`, `compareStrings` (code-unit comparison, no `localeCompare`) and a helper that detects addresses starting with `<nodeType>:`
    - _Requirements: 6.1–6.3, 5.13_
  - [x] 5.2 Create `src/graph/errors.ts` with `GraphBuildError` and `GraphParseError` carrying stable `code` values
    - _Requirements: 5.7, 7.6_
  - [x] 5.3 Create `src/graph/edges/*.ts`, one factory per edge kind (`runs-as` takes an IMDS mode and uses `runsAsWeight`), plus `edges/index.ts`
    - _Requirements: 10.4, 2A.3_
  - [x] 5.4 Unit tests for ID format, uniqueness, comparison order and the edge factories
    - _Requirements: 6.1–6.3, 9.6_

- [x] 6. Implement `ResourceSource` and `mergeSources` (`src/graph/resource.ts`)
  - [x] 6.1 Define `SourceError`, `ResourceSourceResult` and `ResourceSource` (sync or async `load`, no Node-only types) and document the address-uniqueness contract (prefix with a stack or source label)
    - _Requirements: 5A.1–5A.5_
  - [x] 6.2 Implement `mergeSources`: concatenate in input order, never drop a resource, and add one `SourceError` per collision naming the address and both source ids
    - _Requirements: 5A.6, 5A.7_
  - [x] 6.3 Implement `inMemorySource(resources)` for tests
    - _Requirements: 5A.8_
  - [x] 6.4 Unit tests for collisions, ordering, and that no resource is lost
    - _Requirements: 5A.6, 5A.7, 9.6_

- [x] 7. Implement `GraphBuilder` core (`src/graph/builder.ts`)
  - [x] 7.1 Implement address validation: reserved address `internet`, addresses starting with `<nodeType>:` (`INVALID_RESOURCE`), duplicate addresses (`DUPLICATE_ADDRESS`)
    - _Requirements: 4.4, 5.7, 5.13_
  - [x] 7.2 Create nodes with defaults, normalize `tags` and `findings`, accept `sensitivity` on every node type, add the single `internet` node (exposure 1, sensitivity 0, source line 0), and validate with `NodeSchema`
    - _Requirements: 4.1–4.3, 5.3, 5.5, 5.6, 5.11, 6.7_
  - [x] 7.3 Resolve relationships and `fromInternet`: apply weight and technique defaults, reject invalid weights in both modes (`INVALID_WEIGHT`), validate with `EdgeSchema`, add `link()`
    - _Requirements: 5.4, 5.10, 5.12, 2A.4–2A.6_
  - [x] 7.4 Merge duplicate `(from, to, kind)` edges: keep the lowest weight, break ties by evidence order
    - _Requirements: 5.9_
  - [x] 7.5 Sort nodes by `id` and edges by `(from, to, kind)`; build the graphology graph (`multi: true`, key `${from}|${kind}|${to}`, sorted insertion)
    - _Requirements: 5.2, 6.4–6.6, 6.8_
  - [x] 7.6 Unit tests: empty input gives only the internet node, defaults, duplicate merge, `fromInternet` edge, sensitivity on `compute` and `identity`, reserved and node-id-like addresses, duplicate address, invalid weights
    - _Requirements: 4.1–4.4, 5.5–5.13, 9.6_

- [x] 8. Implement strict and lenient modes
  - [x] 8.1 Add the `strict` option (default true): strict throws `MISSING_TARGET`; lenient skips the relationship and records `{ code, address, message }`; sort warnings by `code`, `address`, `message`
    - _Requirements: R5B.1, R5B.3–R5B.6, R5B.8, 5.8_
  - [x] 8.2 Unit tests for both modes: error message content, warning content and order, rest of the graph still built, identical output when nothing is skipped, duplicate addresses and invalid weights still throw in lenient mode
    - _Requirements: R5B.3–R5B.9, 9.6_

- [x] 9. Implement pin and `requiredAccess` resolution
  - [x] 9.1 Resolve each entry as a node ID first, then as a resource address; throw `UNKNOWN_PIN` or `UNKNOWN_REQUIRED_ACCESS` naming the entry in both modes; output resolved node IDs, sorted and deduplicated
    - _Requirements: 3.5–3.8, 3.10, R5B.7_
  - [x] 9.2 Unit tests: ID and address forms resolve to the same node, pins on any node type (for example `compute`), unknown entries throw, results are sorted and deduplicated, `internet` is valid
    - _Requirements: 3.5–3.8, 9.6_

- [x] 10. Implement serialization (`src/graph/serialize.ts`)
  - [x] 10.1 Implement `serializeGraph` (canonical order, fixed key order, sorted tags, 2-space indent, trailing newline)
    - _Requirements: 7.1, 7.5, 6.5–6.7_
  - [x] 10.2 Implement `deserializeGraph`: safe `JSON.parse`, schema validation, version check, dangling edge check, duplicate node check, errors with path and reason, returns canonical order
    - _Requirements: 7.2, 7.6–7.8_
  - [x] 10.3 Implement `toGraphology` and `fromGraphology`, and a `canonicalize` helper
    - _Requirements: 7.3_
  - [x] 10.4 Unit tests for malformed JSON, unsupported version, dangling edge, duplicate node, path in the message, and graphology round trip
    - _Requirements: 7.2–7.9, 9.6_

- [x] 11. Implement the example graph and `scan()`
  - [x] 11.1 Create `src/graph/example.ts` with `exampleResources` and `buildExampleGraph()`: internet → `aws_lb.front` → `aws_instance.web` → `aws_iam_role.web` → `aws_s3_bucket.customers` (sensitivity 0.9), using `runsAsWeight('v1')` for the `runs-as` edge and fake names in `fixtures/example/main.tf`
    - _Requirements: 8.1–8.6_
  - [x] 11.2 Implement `scan(input)`: validate with `ScanInputSchema`, build with `strict: false`, return `ScanResult` with resolved pins, `requiredAccess` and `meta` including `warnings`
    - _Requirements: 3.9, 3.10, R5B.2, R5B.5_
  - [x] 11.3 Unit tests: the example has 5 nodes and 4 edges with weights 1, 1, 1, 1, passes `SecurityGraphSchema`, matches a JSON snapshot; `scan()` returns warnings for a dangling target and the same graph as `buildGraph` otherwise
    - _Requirements: 8.1–8.6, R5B.2, R5B.5, 9.6_

- [x] 12. Write property-based tests (fast-check, `numRuns: 100` or more)
  - [x] 12.1 Create generators in `test/properties/generators.ts`: `arbResources` (unique addresses, relationships only to existing addresses, optional valid weights, optional `fromInternet`), `arbBuildOptions` (pins and `requiredAccess` from generated addresses and node IDs), `arbPermutation`, and a variant with dangling targets for lenient mode
    - _Requirements: 9.1, 9.8_
  - [x] 12.2 Determinism: same input twice, and a full permutation of the same resources (every resource once, with relationships, `fromInternet`, tags and findings shuffled within each resource), give identical Canonical JSON; never a subset. Repeat in lenient mode with dangling targets, including identical `warnings`
    - _Requirements: 6.4, 9.2, R5B.8_
  - [x] 12.3 Endpoints: every edge's `from` and `to` exists in nodes, in both the plain and graphology forms
    - _Requirements: 9.3_
  - [x] 12.4 Round trip: `deserializeGraph(serializeGraph(g))` deep-equals `g` and re-serializes byte-identically, for built graphs and for schema-valid graphs passed through `canonicalize`
    - _Requirements: 7.4, 7.5, 9.4_
  - [x] 12.5 Single internet node: exactly one node of type `internet` with ID `internet`
    - _Requirements: 4.1, 9.5_
  - [x] 12.6 Supporting properties: unique node IDs, unique `(from, to, kind)` edges, sorted output, weights in (0, 10], `fromGraphology(toGraphology(g))` equals `g`, strict and lenient modes agree when no target is missing
    - _Requirements: 5.9, 6.5, 6.6, 2A.5, R5B.9_

- [x] 13. Finalize the public API
  - Export everything listed in the design from `src/index.ts` only (types, schemas, weights, techniques, IDs, `GraphBuilder`, `buildGraph`, serialization, `ResourceSource`, `mergeSources`, `inMemorySource`, edge helpers, example, errors, `scan`)
  - Add a test that imports from the package entry and checks the exports exist; confirm `src` has no `fs`, `child_process` or `apps/*` imports (a lint rule or a grep-based test) and no Halloween names
  - Run `npm run test:engine` and `npm run lint` and `npm run secret-scan`
  - _Requirements: 10.3, 10.5, 5.14, 3.12_

## Follow-up (tracked in another spec)

- [x] 14. Add edge `confidence` (`certain | conditional`) to `model.ts`, `edges/common.ts`, `builder.ts`, `serialize.ts`, tests and snapshots. Requirements and design are already updated (see the change note in `design.md`). Implemented as task 1 of the `iac-parsers` spec.
