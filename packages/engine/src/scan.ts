import { GraphBuildError } from './graph/errors';
import { GraphBuilder } from './graph/builder';
import { GRAPH_VERSION, ScanInputSchema, type ScanInput, type ScanResult } from './graph/model';

/**
 * Build the security graph for a scan. Lenient (strict: false): relationships
 * with a missing target are skipped and reported in `meta.warnings`.
 * Analyses are added by later specs.
 */
export function scan(input: ScanInput): ScanResult {
  const parsed = ScanInputSchema.safeParse(input);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.length ? i.path.map(String).join('.') : '(root)'}: ${i.message}`)
      .join('; ');
    throw new GraphBuildError('INVALID_RESOURCE', `invalid scan input: ${detail}`);
  }
  const { resources, crownJewelPins, requiredAccess } = parsed.data;

  const built = new GraphBuilder()
    .addResources(resources)
    .build({ crownJewelPins, requiredAccess, strict: false });

  return {
    graph: built.graph,
    crownJewelPins: built.crownJewelPins,
    requiredAccess: built.requiredAccess,
    meta: {
      graphVersion: GRAPH_VERSION,
      nodeCount: built.graph.nodes.length,
      edgeCount: built.graph.edges.length,
      warnings: built.warnings,
    },
  };
}
