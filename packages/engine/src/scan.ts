import { GraphBuildError } from './graph/errors';
import { GraphBuilder } from './graph/builder';
import { GRAPH_VERSION, ScanInputSchema, type ScanInput } from './graph/model';
import { analyzeAttackPaths } from './analysis/attack-paths';
import { DEFAULT_CHOKE_TOP_N, annotateFixSet, chokePoints } from './analysis/choke-points';
import { minimalFixSet } from './analysis/min-cut';
import type { AnalyzedScanResult } from './analysis/types';
import { analyzeDetection } from './detection/analyze';
import { pathDetection } from './detection/path-result';
import { analyzeDecoys } from './decoys/analyze';

/**
 * Build the security graph for a scan and analyze it. Lenient (strict: false): relationships
 * with a missing target are skipped and reported in `meta.warnings`.
 *
 * The analysis (entry points, crown jewels, attack paths with risk scores) is a pure function of
 * the graph, the resolved crown jewel pins and `options.kPathsPerJewel` (default 5).
 */
export function scan(input: ScanInput): AnalyzedScanResult {
  const parsed = ScanInputSchema.safeParse(input);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.length ? i.path.map(String).join('.') : '(root)'}: ${i.message}`)
      .join('; ');
    throw new GraphBuildError('INVALID_RESOURCE', `invalid scan input: ${detail}`);
  }
  const { resources, crownJewelPins, requiredAccess, options } = parsed.data;

  const built = new GraphBuilder()
    .addResources(resources)
    .build({ crownJewelPins, requiredAccess, strict: false });

  // Detection coverage fills Edge.logged on a copy of the graph; no analysis reads it, so paths, choke
  // points and the fix set equal those of a scan without detection.
  const detected = options.detection === false ? undefined : analyzeDetection(built.graph, resources);
  const graph = detected?.graph ?? built.graph;

  const analysis = analyzeAttackPaths(graph, built.crownJewelPins, { kPathsPerJewel: options.kPathsPerJewel });

  // Choke points count on the listed paths: every edge that passes the answer key listing rule
  // (closes at least min(2, paths) paths) and the top 5 nodes. The minimal fix set cuts the whole
  // graph, so the k limit never hides a route from it. Blast radius is on demand, not computed here.
  const total = analysis.attackPaths.length;
  const choke = chokePoints(graph, analysis.attackPaths, {
    topEdges: Number.POSITIVE_INFINITY,
    topNodes: DEFAULT_CHOKE_TOP_N,
    minCloses: Math.max(1, Math.min(2, total)),
  });
  const fixSet = annotateFixSet(
    minimalFixSet(graph, { pins: built.crownJewelPins, requiredAccess: built.requiredAccess }),
    analysis.attackPaths,
  );

  // Decoys (lantern-traps): their routes and alarms are read from the detection result; nothing above changes.
  const decoyAnalysis = detected === undefined ? undefined : analyzeDecoys(graph, resources, analysis.attackPaths, detected.edges);
  return {
    graph,
    crownJewelPins: built.crownJewelPins,
    requiredAccess: built.requiredAccess,
    meta: {
      graphVersion: GRAPH_VERSION,
      nodeCount: built.graph.nodes.length,
      edgeCount: built.graph.edges.length,
      warnings: [...built.warnings, ...(decoyAnalysis?.warnings ?? [])],
    },
    ...analysis,
    chokePoints: choke,
    minimalFixSet: fixSet,
    detection: detected === undefined ? { edges: [], paths: [] } : { edges: detected.edges, paths: pathDetection(analysis.attackPaths, detected.edges, decoyAnalysis?.alarms) },
    decoys: decoyAnalysis?.decoys ?? [],
  };
}
