/** Small helpers shared by the scan formatters. Pure. */
import { pathSeverity, type AnalyzedScanResult, type Diagnostic, type PathChange, type Severity } from '@hauntedcloud/engine';

/** Path id (`P1`) to severity, for every listed path. */
export function severitiesOf(scan: Pick<AnalyzedScanResult, 'attackPaths'>): Record<string, Severity> {
  const out: Record<string, Severity> = {};
  for (const p of scan.attackPaths) out[p.id] = pathSeverity(p);
  return out;
}

/** A listed scan path in the shape the engine's renderers take (`PathChange`); nothing is new or closed here. */
export function pathChangeOf(scan: AnalyzedScanResult, index: number): PathChange {
  const path = scan.attackPaths[index];
  if (path === undefined) throw new Error(`no attack path at index ${index}`);
  const d = scan.detection.paths[index];
  return {
    key: path.nodes.join('>'),
    path,
    severity: pathSeverity(path),
    detection:
      d === undefined
        ? null
        : { label: d.label, firstLoggedStep: d.firstLoggedStep, stepCount: path.steps.length, silentSteps: d.silentSteps, stealth: d.stealth },
    evidence: path.steps.flatMap((s, step) => (s.evidence.line >= 1 ? [{ step, file: s.evidence.file, line: s.evidence.line }] : [])),
    newSteps: [],
  };
}

const RANK: Record<Diagnostic['severity'], number> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then notes; order inside a group is kept. */
export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return diagnostics.map((d, i) => ({ d, i })).sort((a, b) => RANK[a.d.severity] - RANK[b.d.severity] || a.i - b.i).map((x) => x.d);
}

export function diagnosticLine(d: Diagnostic): string {
  const where = d.file === undefined ? '' : d.line === undefined ? ` (${d.file})` : ` (${d.file}:${d.line})`;
  return `${d.severity}: ${d.message}${where}`;
}

/** Listed paths as `{ risk, i }`, by risk descending then node sequence (deterministic output order). */
export function rankedPaths(scan: Pick<AnalyzedScanResult, 'attackPaths'>): { risk: AnalyzedScanResult['attackPaths'][number]['risk']; i: number }[] {
  return scan.attackPaths
    .map((p, i) => ({ risk: p.risk, i, key: p.nodes.join('>') }))
    .sort((a, b) => b.risk.score - a.risk.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ risk, i }) => ({ risk, i }));
}
