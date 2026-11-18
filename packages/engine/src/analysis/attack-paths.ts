/**
 * Attack path analysis: entry points, crown jewels and ranked attack paths with risk scores.
 * Definitions: .kiro/steering/graph-model.md; ranking, collapse and scoring: risk-scoring.md.
 *
 * For each crown jewel, Yen's k-shortest simple paths from `internet` on the collapsed graph; the
 * per-jewel lists are merged, ordered by (rankWeight, nodes joined with ">") and numbered P1, P2, ...
 *
 * Pure and deterministic. Never mutates its input. No Node-only APIs.
 */
import { INTERNET_ID, compareStrings } from '../graph/ids';
import { DEFAULT_K_PATHS_PER_JEWEL, type Node, type SecurityGraph } from '../graph/model';
import { scorePath } from '../scoring/risk';
import { collapseEdges, edgeDetail, stepLogged, type CollapsedGraph } from './collapse';
import { describeCrownJewels, describeEntryPoints } from './entry-points';
import { kShortestSimplePaths, type RawPath } from './k-shortest';
import type { AttackPath, AttackPathAnalysis, PathStep } from './types';

export interface AttackPathOptions {
  /** Paths kept per crown jewel (default 5). */
  kPathsPerJewel?: number;
}

type Draft = Omit<AttackPath, 'id' | 'risk'>;

function toDraft(collapsed: CollapsedGraph, raw: RawPath, jewel: string): Draft {
  const steps: PathStep[] = [];
  for (let i = 0; i + 1 < raw.nodes.length; i++) {
    const step = collapsed.step(raw.nodes[i] as string, raw.nodes[i + 1] as string);
    if (step === undefined) throw new Error(`internal error: no step ${raw.nodes[i]} -> ${raw.nodes[i + 1]}`);
    const primary = edgeDetail(step.primary);
    steps.push({
      from: step.from,
      to: step.to,
      kind: primary.kind,
      technique: primary.technique,
      weight: primary.weight,
      confidence: step.confidence,
      evidence: primary.evidence,
      logged: stepLogged(step.edges),
      edges: step.edges.map(edgeDetail),
    });
  }
  return {
    jewel,
    entryPoint: raw.nodes[1] as string,
    nodes: raw.nodes,
    edgeKinds: steps.map((s) => s.kind),
    steps,
    totalWeight: steps.reduce((sum, s) => sum + s.weight, 0),
    rankWeight: raw.weight,
    confidence: steps.some((s) => s.confidence === 'conditional') ? 'conditional' : 'certain',
  };
}

export function analyzeAttackPaths(
  graph: SecurityGraph,
  pins: readonly string[] = [],
  options: AttackPathOptions = {},
): AttackPathAnalysis {
  const k = options.kPathsPerJewel ?? DEFAULT_K_PATHS_PER_JEWEL;
  const entryPoints = describeEntryPoints(graph);
  const crownJewels = describeCrownJewels(graph, pins);
  const collapsed = collapseEdges(graph);
  const nodes: ReadonlyMap<string, Node> = new Map(graph.nodes.map((n) => [n.id, n]));

  const drafts: Draft[] = [];
  if (nodes.has(INTERNET_ID)) {
    for (const jewel of crownJewels) {
      for (const raw of kShortestSimplePaths(collapsed, INTERNET_ID, jewel.node, k)) drafts.push(toDraft(collapsed, raw, jewel.node));
    }
  }
  drafts.sort((a, b) => a.rankWeight - b.rankWeight || compareStrings(a.nodes.join('>'), b.nodes.join('>')));

  const attackPaths: AttackPath[] = drafts.map((draft, index) => ({
    id: `P${index + 1}`,
    ...draft,
    risk: scorePath(draft, nodes),
  }));
  return { entryPoints, crownJewels, attackPaths };
}
