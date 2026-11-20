import { edgeKey } from '@hauntedcloud/engine';
import type { ElementDefinition } from 'cytoscape';
import type { ScanSession } from './load';

/** The edge's detection state as the text the stylesheet selects on. */
export const loggedData = (logged: boolean | null): 'true' | 'false' | 'unknown' => (logged === null ? 'unknown' : logged ? 'true' : 'false');
export interface GraphElements {
  nodes: ElementDefinition[];
  edges: ElementDefinition[];
  /** Largest hop distance reported by the engine (0 when only `internet` is reachable). */
  maxRing: number;
}

/**
 * ScanSession -> Cytoscape elements. Data only: every engine node and edge becomes one element;
 * nothing is added, hidden or merged. Rings come from the engine's hop distances; a node the
 * engine could not reach gets the extra outermost ring (maxRing + 1), which is a layout choice.
 */
export function buildElements(session: ScanSession): GraphElements {
  const { graph } = session.result;
  let maxRing = 0;
  for (const distance of session.hops.values()) if (distance > maxRing) maxRing = distance;

  const nodes = graph.nodes.map<ElementDefinition>((node) => ({
    group: 'nodes',
    data: {
      id: node.id,
      label: node.decoy === true ? `${node.name} (decoy)` : node.name,
      type: node.type,
      isDecoy: node.decoy === true,
      ring: session.hops.get(node.id) ?? maxRing + 1,
      reachable: session.hops.has(node.id),
      isEntry: session.entryPoints.has(node.id),
      isJewel: session.crownJewels.has(node.id),
    },
  }));

  // The engine's detection result per edge (the same value the graph edge carries), as the text the stylesheet selects on.
  const logged = new Map(session.result.detection.edges.map((d) => [d.key, d.logged]));
  const edges = graph.edges.map<ElementDefinition>((edge) => ({
    group: 'edges',
    data: {
      id: edgeKey(edge),
      source: edge.from,
      target: edge.to,
      kind: edge.kind,
      logged: loggedData(logged.get(edgeKey(edge)) ?? edge.logged),
      conditional: edge.confidence === 'conditional',
      choke: session.chokeByEdgeId.has(edgeKey(edge)),
      fixSet: session.fixSetEdgeIds.has(edgeKey(edge)),
    },
  }));

  return { nodes, edges, maxRing };
}
