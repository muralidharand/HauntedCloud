import fc from 'fast-check';
import {
  EDGE_KINDS,
  GRAPH_VERSION,
  NODE_TYPES,
  type Edge,
  type EdgeConfidence,
  type EdgeKind,
  type Node,
  type NormalizedResource,
  type SecurityGraph,
} from '../../src/index';

export const NUM_RUNS = 100;

const NON_INTERNET_TYPES = NODE_TYPES.filter((t) => t !== 'internet');

/** Addresses: mixed case (exercises code-unit sorting), no ':' prefix, no '|', never "internet". */
export const arbAddress = fc
  .stringMatching(/^[A-Za-z_][A-Za-z0-9_./-]{0,10}$/)
  .filter((a) => a !== 'internet');

/** A number in 0..1 that is never -0. */
const arbUnit = fc.integer({ min: 0, max: 100 }).map((n) => n / 100 + 0);

const arbText = fc.string({ maxLength: 12 });

const arbEvidence = fc.record({
  file: fc.constantFrom('a.tf', 'b.tf', 'c.tf'),
  line: fc.integer({ min: 0, max: 50 }),
  statement: fc.constantFrom('s1', 's2', 's3'),
});

const arbKind = fc.constantFrom<EdgeKind>(...EDGE_KINDS);
/** Valid explicit weights in (0, 10]. */
const arbWeight = fc.integer({ min: 1, max: 20 }).map((n) => n / 2);

const arbRelFields = fc.record(
  {
    kind: arbKind,
    technique: fc.constantFrom('T1', 'T2'),
    weight: arbWeight,
    confidence: fc.constantFrom<EdgeConfidence>('certain', 'conditional'),
    evidence: arbEvidence,
    logged: fc.constantFrom(true, false, null),
  },
  { requiredKeys: ['kind', 'evidence'] },
);

export interface ResourceOptions {
  /** Also generate relationships whose target does not exist. */
  dangling?: boolean;
  maxResources?: number;
}

/** Resources with unique addresses; relationships target existing addresses (and optionally missing ones). */
export function arbResources(options: ResourceOptions = {}): fc.Arbitrary<NormalizedResource[]> {
  const { dangling = false, maxResources = 12 } = options;
  return fc.uniqueArray(arbAddress, { maxLength: maxResources }).chain((addresses) => {
    const targets = dangling ? [...addresses, '~missing-1', '~missing-2'] : addresses;
    const arbRelationship =
      targets.length === 0
        ? fc.constant(undefined)
        : fc.tuple(fc.constantFrom(...targets), arbRelFields).map(([to, f]) => ({ to, ...f }));
    return fc.tuple(
      ...addresses.map((address) =>
        fc.record(
          {
            address: fc.constant(address),
            type: fc.constantFrom(...NON_INTERNET_TYPES),
            subtype: arbText,
            name: arbText,
            source: fc.record({ file: fc.constantFrom('a.tf', 'b.tf'), line: fc.integer({ min: 0, max: 50 }) }),
            tags: fc.dictionary(fc.stringMatching(/^[A-Za-z]{1,4}$/), arbText, { maxKeys: 4 }),
            exposure: arbUnit,
            sensitivity: arbUnit,
            findings: fc.array(fc.constantFrom('f1', 'f2', 'f3'), { maxLength: 4 }),
            relationships: fc.array(arbRelationship, { maxLength: 5 }).map((r) => r.filter((x) => x !== undefined)),
            fromInternet: fc.array(arbRelFields, { maxLength: 2 }),
          },
          { requiredKeys: ['address', 'type', 'subtype', 'name', 'source'] },
        ),
      ),
    ) as fc.Arbitrary<NormalizedResource[]>;
  });
}

/** A full permutation (every element exactly once) of a list. */
export function arbPermutation<T>(items: readonly T[]): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
}

/** The same resource with relationships, fromInternet, findings and tag order shuffled. */
function arbShuffledWithin(r: NormalizedResource): fc.Arbitrary<NormalizedResource> {
  return fc
    .tuple(
      arbPermutation(r.relationships ?? []),
      arbPermutation(r.fromInternet ?? []),
      arbPermutation(r.findings ?? []),
      arbPermutation(Object.keys(r.tags ?? {})),
    )
    .map(([relationships, fromInternet, findings, tagKeys]) => {
      const out: NormalizedResource = { ...r, relationships, fromInternet, findings };
      if (r.tags) out.tags = Object.fromEntries(tagKeys.map((k) => [k, (r.tags as Record<string, string>)[k] as string]));
      return out;
    });
}

/** Resources plus a full permutation of the same resources (with inner lists shuffled too). */
export function arbResourcesAndPermutation(
  options: ResourceOptions = {},
): fc.Arbitrary<{ original: NormalizedResource[]; permuted: NormalizedResource[] }> {
  return arbResources(options).chain((original) =>
    arbPermutation(original)
      .chain((order) => fc.tuple(...order.map(arbShuffledWithin)))
      .map((permuted) => ({ original, permuted: permuted as NormalizedResource[] })),
  );
}

/** Pins and requiredAccess drawn from the given resources, as addresses or node ids. */
export function arbBuildOptionsFor(resources: readonly NormalizedResource[]) {
  const refs = [
    'internet',
    ...resources.map((r) => r.address),
    ...resources.map((r) => `${r.type}:${r.address}`),
  ];
  return fc.record({
    crownJewelPins: fc.array(fc.constantFrom(...refs), { maxLength: 4 }),
    requiredAccess: fc.array(
      fc.record({ from: fc.constantFrom(...refs), to: fc.constantFrom(...refs), kind: arbKind }),
      { maxLength: 4 },
    ),
  });
}

/** Arbitrary schema-valid graphs, not necessarily canonical, with unique node ids and unique edges. */
export const arbRawGraph: fc.Arbitrary<SecurityGraph> = fc
  .uniqueArray(fc.stringMatching(/^[A-Za-z0-9_.:/-]{1,10}$/), { maxLength: 8 })
  .chain((ids) => {
    const arbNode = (id: string): fc.Arbitrary<Node> =>
      fc.record({
        id: fc.constant(id),
        type: fc.constantFrom(...NODE_TYPES),
        subtype: fc.string({ unit: 'binary', maxLength: 6 }),
        name: fc.string({ unit: 'binary', maxLength: 6 }),
        source: fc.record({ file: arbText, line: fc.integer({ min: 0, max: 1000 }) }),
        tags: fc.dictionary(fc.stringMatching(/^[A-Za-z]{1,4}$/), fc.string({ unit: 'binary', maxLength: 6 }), { maxKeys: 4 }),
        exposure: arbUnit,
        sensitivity: arbUnit,
        findings: fc.array(arbText, { maxLength: 3 }),
      });
    const arbEdge: fc.Arbitrary<Edge> =
      ids.length === 0
        ? (fc.constant(undefined) as unknown as fc.Arbitrary<Edge>)
        : fc.record({
            from: fc.constantFrom(...ids),
            to: fc.constantFrom(...ids),
            kind: arbKind,
            technique: arbText,
            weight: fc.double({ min: 0.001, max: 10, noNaN: true }),
            confidence: fc.constantFrom<EdgeConfidence>('certain', 'conditional'),
            evidence: fc.record({ file: arbText, line: fc.integer({ min: 0, max: 1000 }), statement: arbText }),
            logged: fc.constantFrom(true, false, null),
          });
    return fc.record({
      version: fc.constant(GRAPH_VERSION),
      nodes: fc.tuple(...ids.map(arbNode)) as fc.Arbitrary<Node[]>,
      edges:
        ids.length === 0
          ? fc.constant([] as Edge[])
          : fc.uniqueArray(arbEdge, { maxLength: 10, selector: (e) => `${e.from}\u0000${e.kind}\u0000${e.to}` }),
    });
  });
