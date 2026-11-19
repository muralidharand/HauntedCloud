/**
 * `diffScans(base, head)`: what a change does to the attack paths.
 * Paths are new or closed by the step rule (steps.ts); entry points and crown jewels by reachability, as
 * remediation validation does (`hopDistances`, `listCrownJewels`). Pure, deterministic, no mutation of inputs.
 * No Node-only APIs.
 */
import { hopDistances, listCrownJewels, listEntryPoints } from '../analysis/basics';
import type { AnalyzedScanResult, AttackPath } from '../analysis/types';
import { compareStrings, INTERNET_ID } from '../graph/ids';
import { DEFAULT_K_PATHS_PER_JEWEL, type Edge } from '../graph/model';
import { edgeKey } from '../graph/serialize';
import { pathSeverity } from './severity';
import { edgeSet, missingSteps, stepKey } from './steps';
import type { ChangeReport, PathChange, StepChange } from './types';

export interface DiffOptions {
  /** The `kPathsPerJewel` both scans used (reported only; default 5). */
  kPathsPerJewel?: number;
}

const sortedDiff = (a: readonly string[], b: readonly string[]): string[] => {
  const other = new Set(b);
  return a.filter((x) => !other.has(x)).sort(compareStrings);
};

function jewelsReached(scan: AnalyzedScanResult): { jewels: string[]; reach: ReadonlyMap<string, number> } {
  const reach = hopDistances(scan.graph, INTERNET_ID);
  return { jewels: listCrownJewels(scan.graph, scan.crownJewelPins).filter((id) => reach.has(id)), reach };
}

function pathChange(scan: AnalyzedScanResult, index: number, newSteps: number[]): PathChange {
  const path = scan.attackPaths[index] as AttackPath;
  const d = scan.detection.paths[index];
  const evidence = path.steps.flatMap((s, step) => (s.evidence.line >= 1 ? [{ step, file: s.evidence.file, line: s.evidence.line }] : []));
  return {
    key: path.nodes.join('>'),
    path,
    severity: pathSeverity(path),
    detection:
      d === undefined
        ? null
        : { label: d.label, firstLoggedStep: d.firstLoggedStep, stepCount: path.steps.length, silentSteps: d.silentSteps, stealth: d.stealth },
    evidence,
    newSteps,
  };
}

const byRiskThenKey = (a: PathChange, b: PathChange): number => b.path.risk.score - a.path.risk.score || compareStrings(a.key, b.key) || compareStrings(a.path.edgeKinds.join(','), b.path.edgeKinds.join(','));

export function diffScans(base: AnalyzedScanResult, head: AnalyzedScanResult, options: DiffOptions = {}): ChangeReport {
  const baseEdges = edgeSet(base.graph);
  const headEdges = edgeSet(head.graph);

  const baseEntries = listEntryPoints(base.graph);
  const headEntries = listEntryPoints(head.graph);
  const b = jewelsReached(base);
  const h = jewelsReached(head);

  const newPaths: PathChange[] = [];
  let kept = 0;
  head.attackPaths.forEach((p, i) => {
    const missing = missingSteps(p, baseEdges);
    if (missing.length > 0) newPaths.push(pathChange(head, i, missing));
    else kept++;
  });
  const closedPaths: PathChange[] = [];
  base.attackPaths.forEach((p, i) => {
    const missing = missingSteps(p, headEdges);
    if (missing.length > 0) closedPaths.push(pathChange(base, i, missing));
  });
  newPaths.sort(byRiskThenKey);
  closedPaths.sort(byRiskThenKey);

  // Detection changes: edges present in both graphs whose `logged` value changed.
  const baseByKey = new Map<string, Edge>(base.graph.edges.map((e) => [edgeKey(e), e]));
  const headPathsByStep = new Map<string, Set<string>>();
  for (const p of head.attackPaths) {
    p.edgeKinds.forEach((kind, i) => {
      const k = stepKey(p.nodes[i] as string, p.nodes[i + 1] as string, kind);
      const set = headPathsByStep.get(k) ?? new Set<string>();
      set.add(p.nodes.join('>'));
      headPathsByStep.set(k, set);
    });
  }
  const newKeys = new Set(newPaths.map((p) => p.key));
  const silenced: StepChange[] = [];
  const restored: StepChange[] = [];
  for (const he of head.graph.edges) {
    const key = edgeKey(he);
    const be = baseByKey.get(key);
    if (be === undefined) continue;
    const before = be.logged;
    const after = he.logged;
    const wasLogged = before === true;
    const isLogged = after === true;
    if (wasLogged === isLogged) continue;
    const paths = [...(headPathsByStep.get(key) ?? [])].filter((k) => !newKeys.has(k)).sort(compareStrings);
    const change: StepChange = {
      key,
      from: he.from,
      to: he.to,
      kind: he.kind,
      before,
      after,
      evidence: { file: (wasLogged ? he : be).evidence.file, line: (wasLogged ? he : be).evidence.line },
      paths,
    };
    (wasLogged ? silenced : restored).push(change);
  }
  silenced.sort((x, y) => compareStrings(x.key, y.key));
  restored.sort((x, y) => compareStrings(x.key, y.key));

  const requiredAccessChanged = base.requiredAccess
    .filter((r) => baseEdges.has(stepKey(r.from, r.to, r.kind)) && !headEdges.has(stepKey(r.from, r.to, r.kind)))
    .map((r) => ({ from: r.from, to: r.to, kind: r.kind as string }))
    .sort((x, y) => compareStrings(`${x.from}|${x.kind}|${x.to}`, `${y.from}|${y.kind}|${y.to}`));

  const newEntryPoints = sortedDiff(headEntries, baseEntries);
  const closedEntryPoints = sortedDiff(baseEntries, headEntries);
  const newlyReachableJewels = sortedDiff(h.jewels, b.jewels);
  const noLongerReachableJewels = sortedDiff(b.jewels, h.jewels);

  return {
    version: 1,
    newEntryPoints,
    closedEntryPoints,
    newlyReachableJewels,
    noLongerReachableJewels,
    newPaths,
    closedPaths,
    keptPathCount: kept,
    silencedSteps: silenced,
    restoredSteps: restored,
    addedEdges: sortedDiff([...headEdges], [...baseEdges]),
    removedEdges: sortedDiff([...baseEdges], [...headEdges]),
    requiredAccessChanged,
    kPathsPerJewel: options.kPathsPerJewel ?? DEFAULT_K_PATHS_PER_JEWEL,
    counts: {
      newEntryPoints: newEntryPoints.length,
      closedEntryPoints: closedEntryPoints.length,
      newPaths: newPaths.length,
      closedPaths: closedPaths.length,
      newlyReachableJewels: newlyReachableJewels.length,
      silencedSteps: silenced.length,
      restoredSteps: restored.length,
    },
  };
}
