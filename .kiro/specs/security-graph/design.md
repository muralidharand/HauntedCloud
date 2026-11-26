# Design Document

## Overview

This design implements the `security-graph` spec in `packages/engine`. It covers the shared graph vocabulary (types and zod schemas), a single default-weight table, a `ResourceSource` interface, a `GraphBuilder` that turns `NormalizedResource[]` into a graphology directed graph, canonical JSON serialization, and an in-code example graph.

Vocabulary, field names and weights follow `.kiro/steering/graph-model.md` exactly. No analysis algorithms, parsers or UI are included.

### Design decisions

- **Zod is the source of truth.** TypeScript types are `z.infer` of the schemas, so types and validation cannot drift (Requirements 1.3, 2.4).
- **Plain data is canonical, graphology is a view.** `SecurityGraph` (sorted arrays) is what we serialize and snapshot. The graphology `DirectedGraph` is built from it in sorted insertion order for stable iteration. Later analyses use the graphology graph.
- **Builder is pure and source-agnostic.** It depends on `NormalizedResource` only. Sources (parsers) sit behind `ResourceSource` (Requirement 5A).
- **One weights module.** `weights.ts` is the only place where weights are defined. Rules override per edge through `NormalizedRelationship.weight`.
- **Order independence by sorting.** The builder sorts everything before insertion, so input order never affects output.
- **Edge identity is `(from, to, kind)`.** Duplicates merge, keeping the lowest weight. The graphology graph is `multi: true` and each edge key is `${from}|${kind}|${to}`, see below.

### Change note: edge `confidence` (added by the `iac-parsers` spec, task 1)

Edges gain `confidence: 'certain' | 'conditional'` (default `'certain'`). Reason: the IAM evaluator in `iac-parsers` returns `unknown` when a `Condition` or policy variable cannot be evaluated; the edge must still exist but be marked, and a text prefix in `evidence.statement` is not queryable.

- `model.ts`: `EdgeConfidenceSchema = z.enum(['certain','conditional'])`; `EdgeSchema` gets `confidence: EdgeConfidenceSchema.default('certain')` (output type: required, input type: optional); `NormalizedRelationshipSchema` gets `confidence: EdgeConfidenceSchema.optional()`; `InboundRelationshipSchema` inherits it.
- `edges/common.ts`: `EdgeOverrides.confidence?` passed through by `makeRelationship`.
- `builder.ts`: `confidence = rel.confidence ?? 'certain'`. Duplicate merge keeps the lowest-weight edge's fields, but the merged `confidence` is `certain` if ANY duplicate is `certain`. `compareCandidates` gets `confidence` as a final tie-breaker so the chosen edge never depends on input order.
- `serialize.ts`: `canonicalEdge` writes keys in the order `from, to, kind, technique, weight, confidence, evidence, logged`; `confidence` is always written.
- `GRAPH_VERSION` stays 1: old JSON without the field parses (default `certain`); new JSON adds one key. Snapshots (`example-scan.test.ts.snap`) are regenerated once; the example graph has only `certain` edges.
- Tests: schema accepts both values and rejects others; default applies; builder default; duplicate merge (certain + conditional -> certain in either order, conditional + conditional -> conditional); canonical key order; round trip with conditional edges; determinism property generators include `confidence`.
- Analyses: conditional edges count as present. Whether a path or score is flagged conditional is decided by the specs that implement them.

### Multi-edge handling

Two nodes can be linked by several kinds (for example `read` and `write` from one role to one bucket). A simple graphology graph allows one edge per node pair, so we use graphology's `MultiDirectedGraph` (the `DirectedGraph` class rejects `multi: true`; self-loops are allowed by default) and give each edge the deterministic key `${from}|${kind}|${to}`. Self-loops are allowed in the model (for example a role that can `escalate` itself) and rejected by nothing.

## Architecture

```mermaid
flowchart LR
  subgraph Sources["ResourceSource implementations (later specs)"]
    TP[terraform-plan]
    TH[terraform-hcl]
    CF[cloudformation]
    IAM[iam-json]
    LIVE[aws-live - future, read-only]
    MEM[in-memory - this spec, tests only]
  end
  Sources -->|NormalizedResource list| MERGE[mergeSources]
  MERGE --> VALIDATE[validate input - ScanInputSchema]
  VALIDATE --> GB[GraphBuilder]
  W[weights.ts - default weight table] --> GB
  T[techniques.ts - default ATT&CK table] --> GB
  GB -->|sorted, validated| SG[SecurityGraph - plain data]
  SG -->|toGraphology| G[graphology DirectedGraph]
  SG -->|serializeGraph| J[Canonical JSON]
  J -->|deserializeGraph + schema| SG
  G -->|fromGraphology| SG
  SG --> SR[ScanResult]
```

### Build data flow

```mermaid
sequenceDiagram
  participant C as Caller
  participant B as GraphBuilder
  participant S as Schemas
  C->>B: build(resources, {pins, requiredAccess})
  B->>B: check duplicate addresses
  B->>B: create nodes with ids and defaults, add internet node
  B->>S: NodeSchema.parse for each node
  B->>B: resolve relationships, check targets exist
  B->>B: apply weight and technique defaults, validate weight
  B->>S: EdgeSchema.parse for each edge
  B->>B: merge duplicate (from,to,kind), keep lowest weight
  B->>B: sort nodes by id, edges by from,to,kind
  B->>B: validate pins and requiredAccess against node ids
  B-->>C: { graph: SecurityGraph, g: DirectedGraph }
```

### Package layout (per `structure.md`)

```
packages/engine/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── graph/
│   │   ├── model.ts          # zod schemas + inferred types
│   │   ├── weights.ts        # DEFAULT_EDGE_WEIGHTS, runsAsWeight
│   │   ├── techniques.ts     # DEFAULT_TECHNIQUES per edge kind
│   │   ├── ids.ts            # nodeId(), compare()
│   │   ├── resource.ts       # NormalizedResource schema, ResourceSource, mergeSources
│   │   ├── builder.ts        # GraphBuilder
│   │   ├── serialize.ts      # serializeGraph, deserializeGraph, toGraphology, fromGraphology
│   │   ├── errors.ts         # GraphBuildError, GraphParseError
│   │   ├── example.ts        # exampleResources, buildExampleGraph
│   │   └── edges/            # one small helper module per edge kind (see below)
│   └── index.ts              # public API
└── test/
    ├── graph/                # unit tests
    └── properties/           # fast-check tests + generators
```

`src/graph/edges/*.ts` contains one tiny factory per edge kind, for example `network.ts` exports `networkEdge(to, evidence, overrides?)`, returning a `NormalizedRelationship` with `kind: 'network'`. This keeps parsers from repeating kind strings and gives each kind a home for kind-specific logic (for example `runs-as` uses `runsAsWeight`). An `edges/index.ts` re-exports them.

## Components and Interfaces

### model.ts

```ts
import { z } from 'zod';

export const GRAPH_VERSION = 1 as const;

export const NODE_TYPES = [
  'internet', 'entry', 'compute', 'identity', 'policy',
  'data', 'secret', 'ai', 'logging',
] as const;
export const NodeTypeSchema = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const EDGE_KINDS = [
  'network', 'runs-as', 'assume', 'pass-role', 'escalate',
  'read', 'write', 'invoke', 'credential', 'prompt',
] as const;
export const EdgeKindSchema = z.enum(EDGE_KINDS);
export type EdgeKind = z.infer<typeof EdgeKindSchema>;

const unit = z.number().finite().min(0).max(1);

export const SourceRefSchema = z.object({
  file: z.string(),
  line: z.number().int().min(0),   // 0 = unknown line
}).strict();
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const EvidenceSchema = z.object({
  file: z.string(),
  line: z.number().int().min(0),
  statement: z.string(),
}).strict();
export type Evidence = z.infer<typeof EvidenceSchema>;

export const NodeSchema = z.object({
  id: z.string().min(1),
  type: NodeTypeSchema,
  subtype: z.string(),                      // e.g. 'aws_s3_bucket'
  name: z.string(),
  source: SourceRefSchema,
  tags: z.record(z.string(), z.string()),
  exposure: unit,
  sensitivity: unit,                        // allowed on ALL node types
  findings: z.array(z.string()),
}).strict();
export type Node = z.infer<typeof NodeSchema>;

export const EdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: EdgeKindSchema,
  technique: z.string(),                    // ATT&CK id or 'OWASP LLM01'
  weight: z.number().finite().gt(0).max(10),
  confidence: EdgeConfidenceSchema.default('certain'),   // 'certain' | 'conditional'
  evidence: EvidenceSchema,
  logged: z.boolean().nullable(),
}).strict();
export type Edge = z.infer<typeof EdgeSchema>;

export const SecurityGraphSchema = z.object({
  version: z.literal(GRAPH_VERSION),
  nodes: z.array(NodeSchema),
  edges: z.array(EdgeSchema),
}).strict();
export type SecurityGraph = z.infer<typeof SecurityGraphSchema>;
```

`line` is `.min(0)` where 0 means "unknown line" (needed for live AWS sources that have no file lines). This rule is recorded in `.kiro/steering/graph-model.md`. It applies to both `source.line` and `evidence.line`.

Scan types:

```ts
export const RequiredAccessSchema = z.object({
  from: z.string().min(1),   // node id
  to: z.string().min(1),     // node id
  kind: EdgeKindSchema,
}).strict();
export type RequiredAccess = z.infer<typeof RequiredAccessSchema>;

export const ScanOptionsSchema = z.object({
  kPathsPerJewel: z.number().int().positive().default(3),
}).passthrough();                                   // later specs add keys
export type ScanOptions = z.infer<typeof ScanOptionsSchema>;

export const ScanInputSchema = z.object({
  resources: z.array(NormalizedResourceSchema),
  crownJewelPins: z.array(z.string().min(1)).default([]),
  requiredAccess: z.array(RequiredAccessSchema).default([]),
  options: ScanOptionsSchema.default({}),
}).strict();
export type ScanInput = z.input<typeof ScanInputSchema>;

export const ScanMetaSchema = z.object({
  graphVersion: z.literal(GRAPH_VERSION),
  nodeCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
  warnings: z.array(BuildWarningSchema),
}).strict();

export const ScanResultSchema = z.object({
  graph: SecurityGraphSchema,
  crownJewelPins: z.array(z.string()),
  requiredAccess: z.array(RequiredAccessSchema),
  meta: ScanMetaSchema,
}).passthrough();                                    // analyses add optional fields
export type ScanResult = z.infer<typeof ScanResultSchema>;
```

`NormalizedResourceSchema` lives in `resource.ts` and `model.ts` imports it, or both live in `model.ts` to avoid a circular import. Decision: put `NormalizedResourceSchema` in `model.ts` and have `resource.ts` hold only `ResourceSource` and `mergeSources`.

### weights.ts

```ts
import type { EdgeKind } from './model';

export const DEFAULT_EDGE_WEIGHTS: Readonly<Record<EdgeKind, number>> = {
  network: 1, credential: 1, read: 1, write: 1,
  'runs-as': 2, assume: 2, invoke: 2,
  'pass-role': 3, escalate: 3, prompt: 3,
};

export type ImdsMode = 'v1' | 'v2-required' | 'unknown';

/** runs-as weight: IMDSv1 enabled = 1, IMDSv2 required = 3, unknown = 2. */
export function runsAsWeight(imds: ImdsMode): number {
  return imds === 'v1' ? 1 : imds === 'v2-required' ? 3 : DEFAULT_EDGE_WEIGHTS['runs-as'];
}

export function defaultWeight(kind: EdgeKind): number {
  return DEFAULT_EDGE_WEIGHTS[kind];
}
```

`Record<EdgeKind, number>` makes a missing kind a compile error. A unit test compares the table against the values in `graph-model.md` literally.

### techniques.ts

```ts
export const DEFAULT_TECHNIQUES: Readonly<Record<EdgeKind, string>> = {
  network: 'T1190',
  'runs-as': 'T1552.005',
  assume: 'T1078.004',
  'pass-role': 'T1548',
  escalate: 'T1098',
  read: 'T1530',
  write: 'T1565',
  invoke: 'T1648',
  credential: 'T1552',
  prompt: 'OWASP LLM01',
};
```

### NormalizedResource

```ts
export const NormalizedRelationshipSchema = z.object({
  to: z.string().min(1),                 // target resource ADDRESS (not node id)
  kind: EdgeKindSchema,
  technique: z.string().optional(),
  weight: z.number().optional(),         // validated by builder: finite, >0, <=10
  confidence: EdgeConfidenceSchema.optional(),   // default 'certain'
  evidence: EvidenceSchema,
  logged: z.boolean().nullable().optional(),
}).strict();

export const NormalizedResourceSchema = z.object({
  address: z.string().min(1),            // stable, e.g. 'aws_s3_bucket.logs'
  type: NodeTypeSchema.exclude(['internet']),
  subtype: z.string(),
  name: z.string(),
  source: SourceRefSchema,
  tags: z.record(z.string(), z.string()).optional(),
  exposure: z.number().optional(),       // validated through NodeSchema
  sensitivity: z.number().optional(),
  findings: z.array(z.string()).optional(),
  relationships: z.array(NormalizedRelationshipSchema).default([]),
  // inbound edges from the virtual internet node to THIS resource
  fromInternet: z.array(InboundRelationshipSchema).default([]),
}).strict();
export type NormalizedResource = z.input<typeof NormalizedResourceSchema>;
```

`InboundRelationshipSchema` is declared before `NormalizedResourceSchema`:

```ts
export const InboundRelationshipSchema = NormalizedRelationshipSchema.omit({ to: true });
```

Relationships reference **addresses**, which the builder maps to node IDs. Parsers therefore never need to know the ID format. The type excludes `internet`, so declaring an `internet` resource fails schema validation (Requirement 4.4). An address of `internet` is also rejected explicitly.

Edges that start at the internet node (for example `internet → load balancer`) are declared on the target resource through the `fromInternet` list shown above. This keeps the internet node virtual: nothing declares it, but any resource can say "the internet reaches me by this kind of edge, with this evidence." Whether it is exposed is still computed by later analyses; the builder only records declared edges. This is the answer to "who adds `internet → X`?" and is the only place the internet node gets outgoing edges.

### ResourceSource

```ts
export interface SourceError {
  source: string;       // source id
  message: string;
  file?: string;
  line?: number;
}

export interface ResourceSourceResult {
  resources: NormalizedResource[];
  errors: SourceError[];
}

export interface ResourceSource<TInput = unknown> {
  readonly id: 'terraform-plan' | 'terraform-hcl' | 'cloudformation'
            | 'iam-json' | 'aws-live' | 'in-memory' | (string & {});
  load(input: TInput): ResourceSourceResult | Promise<ResourceSourceResult>;
}

export function mergeSources(results: ResourceSourceResult[]): ResourceSourceResult;
```

`mergeSources` concatenates resources and errors in input order and appends collision errors. **Address uniqueness contract.** Addresses MUST be unique across all sources in one scan. A source prefixes its addresses with a stack or source label when collisions are possible, for example `prod/aws_s3_bucket.logs`. `mergeSources` never drops anything: the previous "keeps the first and drops later duplicates" behavior is removed. It returns every resource in input order, plus one `SourceError` per collision that names the address and both source ids. The builder then rejects the collision with `DUPLICATE_ADDRESS` in both modes.

The only concrete source here is `inMemorySource(resources)`, used by tests and the example graph. Sources receive strings or parsed objects only, never file paths (no `fs` in the engine); `aws-live` is documented as read-only.

### ids.ts

```ts
export const INTERNET_ID = 'internet';

/** Node id = `<type>:<address>`; pure and deterministic. */
export function nodeId(type: NodeType, address: string): string {
  return type === 'internet' ? INTERNET_ID : `${type}:${address}`;
}

/** Locale-independent code-unit comparison. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
```

Never use `localeCompare`. Because `type` is part of the ID, an address is unique per input (duplicate check is on address alone, so the same address cannot appear under two types; this is stricter and simpler).

Relationships resolve targets by address, so the builder holds `Map<address, Node>` internally. Address-to-ID mapping is a pure function of the resource list.

### GraphBuilder

```ts
export interface BuildOptions {
  /** Node ids or resource addresses. */
  crownJewelPins?: string[];
  /** `from` and `to` may be node ids or resource addresses. */
  requiredAccess?: RequiredAccess[];
  /** Default true. scan() passes false. */
  strict?: boolean;
}

export const BuildWarningSchema = z.object({
  code: z.literal('MISSING_TARGET'),          // union grows if more warning codes are added
  address: z.string(),                        // declaring resource address
  message: z.string(),
}).strict();
export type BuildWarning = z.infer<typeof BuildWarningSchema>;

export interface BuildResult {
  graph: SecurityGraph;                       // canonical plain data
  g: MultiDirectedGraph<Node, Edge>;         // graphology view
  crownJewelPins: string[];                   // resolved node ids, sorted, deduplicated
  requiredAccess: RequiredAccess[];           // resolved node ids, sorted, deduplicated
  warnings: BuildWarning[];                   // always [] in strict mode
}

export class GraphBuilder {
  addResource(r: NormalizedResource): this;
  addResources(rs: readonly NormalizedResource[]): this;
  /** Add a relationship by address after the fact; either direction of declaration. */
  link(fromAddress: string, rel: NormalizedRelationship): this;
  build(opts?: BuildOptions): BuildResult;
}

export function buildGraph(rs: readonly NormalizedResource[], opts?: BuildOptions): BuildResult;
```

`build()` steps (all errors are `GraphBuildError` with a `code` and a message that names the offending address):

1. Parse each resource with `NormalizedResourceSchema`. Reject address `internet` (`RESERVED_ADDRESS`).
2. Reject duplicate addresses (`DUPLICATE_ADDRESS`).
3. Create nodes with defaults: `exposure` 0, `sensitivity` 0, `tags` `{}`, `findings` `[]`. Normalize `tags` key order and `findings` (sorted by code unit, deduplicated). Validate each with `NodeSchema`.
4. Add the internet node: `{ id: 'internet', type: 'internet', subtype: 'internet', name: 'Internet', source: { file: '', line: 0 }, tags: {}, exposure: 1, sensitivity: 0, findings: [] }`.
5. Resolve relationships (including those added by `link()` and `fromInternet`). A missing target depends on `strict`:
   - `strict: true` (default for `buildGraph`, `GraphBuilder.build` and tests): throw `MISSING_TARGET` naming the source resource and target address.
   - `strict: false` (used by `scan()`): skip the relationship and record `{ code: 'MISSING_TARGET', address: <declaring address>, message }`.
   Duplicate addresses (step 2) and invalid weights (step 6) throw in both modes. A relationship skipped in step 5 is not validated further. A `link()` whose *source* address is unknown is a programming error and throws `MISSING_TARGET` naming the source in both modes.
6. Apply defaults: `weight = rel.weight ?? defaultWeight(kind)`, `technique = rel.technique ?? DEFAULT_TECHNIQUES[kind]`, `logged = rel.logged ?? null`. A weight that is not finite, is ≤ 0, or is above 10 gives `INVALID_WEIGHT` naming the resource and relationship. Validate each with `EdgeSchema`.
7. Merge duplicates on `(from, to, kind)`: keep the lowest weight. When weights tie, keep the edge whose `evidence` sorts first by `(file, line, statement)`, so the result does not depend on input order. The merged edge's `confidence` is `certain` if any duplicate is `certain`.
8. Sort nodes by `id` and edges by `(from, to, kind)` with `compareStrings`.
9. Resolve and validate `crownJewelPins` and `requiredAccess` (in both modes, because they are explicit user input):
   - `resolveRef(value)`: if `value` is a node ID in the graph, return it; otherwise, if `value` is a resource address, return that resource's node ID; otherwise throw (`UNKNOWN_PIN` for pins, `UNKNOWN_REQUIRED_ACCESS` for `requiredAccess`, naming the entry). `internet` resolves to the internet node.
   - Node IDs win over addresses. A collision needs an address that is itself the node ID of a different resource (for example the address `data:aws_s3_bucket.x` while another resource of type `data` has the address `aws_s3_bucket.x`). The builder rejects such addresses up front with `INVALID_RESOURCE` ("address looks like a node id"): any address that starts with `<nodeType>:` is invalid. This makes the lookup unambiguous.
   - Store resolved IDs, sorted by code unit and deduplicated. `requiredAccess` is sorted by `(from, to, kind)`.
10. Sort warnings by `code`, `address`, `message`.
11. Create the graphology graph via `toGraphology(graph)`.

`GraphBuilder` is a thin collector; all logic lives in `build()`, which is a pure function of the collected resources. Calling `build()` twice gives equal results.

Pins and `requiredAccess` endpoints may be given as a node ID (for example `data:aws_s3_bucket.customers`) or as a resource address (`aws_s3_bucket.customers`); step 9 resolves them to node IDs, and `ScanResult` carries node IDs only. A pin on any node type is valid, including `compute` (database on an EC2 instance).

### serialize.ts

```ts
export function serializeGraph(g: SecurityGraph): string;
export function deserializeGraph(json: string): SecurityGraph;
export function toGraphology(g: SecurityGraph): DirectedGraph<Node, Edge>;
export function fromGraphology(g: DirectedGraph<Node, Edge>): SecurityGraph;
```

**Canonical JSON.** `serializeGraph` re-sorts nodes and edges, then writes keys in a fixed order (edges: `from, to, kind, technique, weight, confidence, evidence, logged`) using explicit key lists from the schema (not `Object.keys` insertion order), with `tags` keys sorted, 2-space indentation, and a trailing newline. Tags are the only free-form-key objects, so only they need sorting. Output is the same on any machine because the result contains only strings, finite numbers, booleans and null.

**Parse.** `deserializeGraph` does `JSON.parse` (wrapped, so syntax errors become `GraphParseError`), then `SecurityGraphSchema.safeParse`, then cross-checks:

- unsupported `version` gives an error naming the version;
- schema failures list each issue path and message (for example `edges.3.weight: ...`);
- an edge endpoint missing from `nodes` gives an error naming the edge;
- duplicate node IDs give an error.

It returns the graph in canonical order, so a hand-edited unsorted file still normalizes. Round trip: `deserializeGraph(serializeGraph(g))` deep-equals `g` and re-serializes byte-identically, provided `g` was already canonical. The property tests generate canonical graphs through the builder, plus raw schema-valid graphs that go through a `canonicalize()` helper first.

**graphology conversion.** `toGraphology` inserts nodes in sorted order and edges in sorted order with key `${from}|${kind}|${to}`. Node attributes are the whole `Node` object; edge attributes are the `Edge` object. `fromGraphology` reads attributes back and sorts, so it does not depend on graphology's insertion order.

Number caveat: JSON cannot represent `NaN` or `Infinity`. Schemas require finite numbers, so nothing is lost. `-0` serializes as `0`; schemas accept `0` and the generators avoid `-0`.

### example.ts

```ts
export const exampleResources: NormalizedResource[];
export function buildExampleGraph(): BuildResult;
```

Content (fake names, fixture path, no secrets):

| address | type | subtype | notes |
| --- | --- | --- | --- |
| `aws_lb.front` | `entry` | `aws_lb` | `fromInternet: [{ kind: 'network' }]`, exposure 1 |
| `aws_instance.web` | `compute` | `aws_instance` | |
| `aws_iam_role.web` | `identity` | `aws_iam_role` | |
| `aws_s3_bucket.customers` | `data` | `aws_s3_bucket` | sensitivity 0.9 |

Relationships and weights:

- `internet → entry:aws_lb.front`, `network`, weight 1 (default)
- `entry:aws_lb.front → compute:aws_instance.web`, `network`, weight 1 (default)
- `compute:aws_instance.web → identity:aws_iam_role.web`, `runs-as`, weight 1 (`runsAsWeight('v1')`)
- `identity:aws_iam_role.web → data:aws_s3_bucket.customers`, `read`, weight 1 (default)

All `source.file` values are `fixtures/example/main.tf`. The `exposure` of the load balancer is set directly in the example because exposure computing belongs to a later spec.

```mermaid
flowchart LR
  I((internet)) -- "network w1" --> LB[entry: aws_lb.front]
  LB -- "network w1" --> EC2[compute: aws_instance.web]
  EC2 -- "runs-as w1 IMDSv1" --> R[identity: aws_iam_role.web]
  R -- "read w1" --> S3[(data: aws_s3_bucket.customers)]
```

### Public API (`src/index.ts`)

Exports: all model types and schemas, `DEFAULT_EDGE_WEIGHTS`, `defaultWeight`, `runsAsWeight`, `DEFAULT_TECHNIQUES`, `nodeId`, `INTERNET_ID`, `GraphBuilder`, `buildGraph`, serialization functions, `ResourceSource`, `mergeSources`, `inMemorySource`, edge helpers, the example, and error classes.

`scan(input)` is declared in `structure.md` as the engine's public entry point. This spec provides a first version: validate `ScanInput`, build the graph with `strict: false`, and return `ScanResult` with the warnings in `meta.warnings` and no analysis. Later specs extend it.

```ts
export function scan(input: ScanInput): ScanResult;
```

## Data Models

Summary of the shapes (full zod code above):

- `Node`: `{ id, type, subtype, name, source: {file, line}, tags, exposure, sensitivity, findings }`
- `Edge`: `{ from, to, kind, technique, weight, confidence, evidence: {file, line, statement}, logged }`
- `SecurityGraph`: `{ version: 1, nodes: Node[], edges: Edge[] }`
- `ScanInput`: `{ resources, crownJewelPins, requiredAccess, options }`
- `ScanResult`: `{ graph, crownJewelPins, requiredAccess, meta }`

```mermaid
classDiagram
  class SecurityGraph { version: 1; nodes: Node[]; edges: Edge[] }
  class Node { id; type; subtype; name; source; tags; exposure; sensitivity; findings }
  class Edge { from; to; kind; technique; weight; confidence; evidence; logged }
  class Evidence { file; line; statement }
  class NormalizedResource { address; type; subtype; name; source; relationships; fromInternet }
  class ScanInput { resources; crownJewelPins; requiredAccess; options }
  class ScanResult { graph; crownJewelPins; requiredAccess; meta }
  SecurityGraph "1" o-- "*" Node
  SecurityGraph "1" o-- "*" Edge
  Edge --> Evidence
  ScanInput "1" o-- "*" NormalizedResource
  ScanResult --> SecurityGraph
```

## Error Handling

All thrown errors extend `Error` and carry a stable `code`:

| Class | Codes |
| --- | --- |
| `GraphBuildError` | `RESERVED_ADDRESS`, `DUPLICATE_ADDRESS`, `MISSING_TARGET` (strict mode only; lenient mode records a warning), `INVALID_WEIGHT`, `INVALID_RESOURCE`, `UNKNOWN_PIN`, `UNKNOWN_REQUIRED_ACCESS` |
| `GraphParseError` | `INVALID_JSON`, `SCHEMA`, `UNSUPPORTED_VERSION`, `DANGLING_EDGE`, `DUPLICATE_NODE` |

Messages name the address, edge or path involved. Zod issues are flattened into `path: message` lines. The builder collects the first error only (fail fast), which keeps behavior deterministic; reporting many errors is the parsers' job through `SourceError`.

## Testing Strategy

Vitest plus fast-check (at least 100 runs per property, `numRuns: 100`, fixed `seed` printed on failure).

### Generators (`test/properties/generators.ts`)

- `arbResources`: 0 to 25 resources with unique addresses (`fc.uniqueArray` on address), random node types (excluding `internet`), exposure and sensitivity in 0..1, relationships only to existing addresses with random kinds, optional valid weights, and optional `fromInternet` edges. Strings use ASCII and some Unicode to exercise sorting.
- `arbBuildOptions`: pins and `requiredAccess` drawn from the generated node IDs.

### Required properties

1. **Determinism:** `serializeGraph(buildGraph(rs).graph)` equals the same for a second build and for a full permutation of `rs`, so every resource appears exactly once. Use `fc.shuffledSubarray(rs, { minLength: rs.length, maxLength: rs.length })` or a small `arbPermutation` helper in the generators. Relationship lists (and `fromInternet`, `tags` insertion order, `findings` order) are shuffled within each resource too. A subset is never used, since it would change the graph. Also check that the same holds in lenient mode for inputs with dangling targets, including identical `warnings`.
2. **Endpoints exist:** every edge's `from` and `to` is in the node ID set; also true for the graphology view.
3. **Round trip:** `deserializeGraph(serializeGraph(g))` deep-equals `g` and re-serializes byte-identically.
4. **Single internet:** exactly one node of type `internet`, with ID `internet`.

Supporting properties: node IDs are unique; edges are unique on `(from, to, kind)`; edges are sorted; every weight is in (0, 10]; `fromGraphology(toGraphology(g))` equals `g`.

### Unit tests

- Schema rejections: exposure/sensitivity out of range, unknown node type, unknown edge kind, weight 0, negative, `NaN`, above 10, `logged` of the wrong type, `confidence` outside `certain | conditional`.
- Weights: the table equals the steering values; `runsAsWeight` for `v1`, `v2-required`, `unknown`; relationship override respected; invalid override rejected.
- Build modes: strict throws `MISSING_TARGET` and names source and target; lenient skips the relationship, returns a warning with `code`, `address` and `message`, and still builds the rest; warnings are sorted and independent of resource order; duplicate addresses and invalid weights throw in both modes; unknown pins and `requiredAccess` entries throw in both modes; with no dangling targets both modes give identical graphs; `scan()` is lenient and returns `meta.warnings`.
- Pin resolution: a pin given as a node ID and as an address resolve to the same node ID; endpoints in `requiredAccess` likewise; unknown values throw; addresses that start with `<nodeType>:` are rejected with `INVALID_RESOURCE`; results are sorted and deduplicated.
- Sources: `mergeSources` keeps every resource, reports each collision with address and both source ids, and the builder then throws `DUPLICATE_ADDRESS`.
- Builder: empty input gives only the internet node; duplicate address; reserved address; duplicate merge keeps the lowest weight; sensitivity accepted on all node types (including `compute` and `identity`); pins on any node type accepted; unknown pin rejected; `requiredAccess` validation; defaults applied.
- Serialization: malformed JSON, unsupported version, dangling edge, duplicate node, error messages include the path.
- Sources: `mergeSources` reports duplicates and keeps order; `inMemorySource` round trip.
- Example: builds, validates against the schema, has 5 nodes and 4 edges, bucket sensitivity ≥ 0.7, `runs-as` weight 1.
- Snapshot: `buildExampleGraph().graph` serialized JSON snapshot.

### Out of scope here

The property "adding an edge never shrinks a blast radius" and the other analysis properties in `graph-model.md` belong to the specs that implement those analyses.

## Package setup

`packages/engine/package.json`: name `@hauntedcloud/engine`, `"type": "module"`, `main`/`types` pointing at `src/index.ts` for workspace use, scripts `test` (`vitest run`), `lint` (`eslint . && tsc --noEmit`), and dependencies `graphology`, `zod`, with dev dependencies `fast-check`, `vitest`, `typescript`, `eslint`. All versions are pinned exactly; exact versions are chosen from the registry at install time (task 1). `tsconfig.json` uses `strict: true`, `target` ES2022, `module` ESNext, `moduleResolution` Bundler, and no Node types in `src` so that `fs` and similar APIs fail to compile.

## Revisions after implementation

What changed after this spec was built, and why. The steering files (`graph-model.md` first) are the authority; this list says where the original text above no longer matches the code.

- **Graph class.** The code uses graphology's `MultiDirectedGraph`. `DirectedGraph` rejects `multi: true`, and one node pair needs several edge kinds. The design text was already corrected during the work.
- **Edge `confidence`** (`certain` | `conditional`) was added by the `iac-parsers` spec (task 1): an IAM `Condition` the engine cannot evaluate must not change a weight or hide in the evidence text. Duplicate edges merge to `certain` if any duplicate is `certain`.
- **Edge `logged`** (`true` | `false` | `null`) was added by `detection-coverage`. Parsers and the builder leave it `null`; only the detection analysis fills it. It is not part of edge identity.
- **Node `decoy`** (optional `true`) was added by `lantern-traps`. A decoy has sensitivity 0, no outgoing edge, and never counts in paths, choke points, the fix set or blast radius node counts.
- **Sensitivity rule** is in `graph/sensitivity.ts` (`defaultSensitivity`, `CROWN_JEWEL_THRESHOLD`). The builder does not apply it; each parser does. This was missing from the first plan and was found during `iac-parsers` task 10.
- **`SourceError`** gained `severity` (`error` | `warning` | `info`) and `code`; `BuildWarning.code` gained decoy codes.
- **Not built:** the `rules/` layer and the `test:rules` suite. `npm run test:rules` prints "NO RULE TESTS FOUND" and runs nothing. The attack-path, fix-cost and detection modules took over what the rule files were meant to hold.
