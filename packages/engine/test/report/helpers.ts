import { type AttackPath, type ChangeReport, type PathChange } from '../../src/index';

const EMPTY_COUNTS = { newEntryPoints: 0, closedEntryPoints: 0, newPaths: 0, closedPaths: 0, newlyReachableJewels: 0, silencedSteps: 0, restoredSteps: 0 };

export interface MadePath {
  nodes: string[];
  score?: number;
  conditional?: boolean;
  /** 1-based line for each step (0 = unknown). Default: 10 + step. */
  lines?: number[];
  file?: string;
}

export function makePath(spec: MadePath, index = 0): AttackPath {
  const kinds = spec.nodes.slice(1).map((_, i) => (i === 0 ? 'network' : i === spec.nodes.length - 2 ? 'read' : 'runs-as'));
  return {
    id: `P${index + 1}`,
    jewel: spec.nodes[spec.nodes.length - 1] as string,
    entryPoint: spec.nodes[1] as string,
    nodes: spec.nodes,
    edgeKinds: kinds as AttackPath['edgeKinds'],
    steps: kinds.map((kind, i) => ({
      from: spec.nodes[i] as string,
      to: spec.nodes[i + 1] as string,
      kind,
      technique: 'T1190',
      weight: 1,
      confidence: 'certain' as const,
      evidence: { file: spec.file ?? 'main.tf', line: spec.lines?.[i] ?? 10 + i, statement: 's' },
      logged: null,
      edges: [],
    })) as AttackPath['steps'],
    totalWeight: kinds.length,
    rankWeight: kinds.length,
    confidence: spec.conditional === true ? 'conditional' : 'certain',
    risk: { exposure: 1, exploitability: 1, impact: 1, score: spec.score ?? 80 },
  };
}

export function makeChange(spec: MadePath, index = 0, detection: PathChange['detection'] = null): PathChange {
  const path = makePath(spec, index);
  return {
    key: path.nodes.join('>'),
    path,
    severity: path.confidence === 'certain' ? 'critical' : 'high',
    detection,
    evidence: path.steps.flatMap((s, step) => (s.evidence.line >= 1 ? [{ step, file: s.evidence.file, line: s.evidence.line }] : [])),
    newSteps: [0],
  };
}

export function makeReport(newPaths: PathChange[] = [], closedPaths: PathChange[] = [], extra: Partial<ChangeReport> = {}): ChangeReport {
  const r: ChangeReport = {
    version: 1,
    newEntryPoints: [],
    closedEntryPoints: [],
    newlyReachableJewels: [],
    noLongerReachableJewels: [],
    newPaths,
    closedPaths,
    keptPathCount: 0,
    silencedSteps: [],
    restoredSteps: [],
    addedEdges: [],
    removedEdges: [],
    requiredAccessChanged: [],
    kPathsPerJewel: 5,
    counts: { ...EMPTY_COUNTS },
    ...extra,
  };
  r.counts = { ...r.counts, newPaths: newPaths.length, closedPaths: closedPaths.length, newEntryPoints: r.newEntryPoints.length, closedEntryPoints: r.closedEntryPoints.length, newlyReachableJewels: r.newlyReachableJewels.length, silencedSteps: r.silencedSteps.length, restoredSteps: r.restoredSteps.length };
  return r;
}

export const HOSTILE = 'a"<b>[c]|`d`\\$e{f}\ng_';
export const hostileNodes = ['internet', `entry:${HOSTILE}`, 'data:aws_s3_bucket.vault'];
