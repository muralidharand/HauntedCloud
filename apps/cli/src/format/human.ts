/** Human-readable scan output. Plain text; colour only through the style object. */
import {
  detectionText,
  filterByMinRisk,
  hiddenText,
  pathLabels,
  type AnalyzedScanResult,
  type ChokeStep,
  type Diagnostic,
} from '@hauntedcloud/engine';
import type { Style } from '../style';
import type { FixView } from './fixes';
import { diagnosticLine, pathChangeOf, rankedPaths, sortDiagnostics } from './paths';

export interface HumanScanInput {
  file: string;
  scan: AnalyzedScanResult;
  fixes: FixView;
  diagnostics: readonly Diagnostic[];
  top: number;
  minRisk?: number;
  style: Style;
}

const arrow = (nodes: readonly string[]): string => pathLabels(nodes).join(' → ');
const stepText = (s: ChokeStep): string => `${s.from} → ${s.to} (${s.kind})`;
const indent = (text: string, pad: string): string =>
  text.trimEnd().split('\n').map((l) => (l === '' ? '' : `${pad}${l}`)).join('\n');

export function renderHumanScan(input: HumanScanInput): string {
  const { scan, style: s } = input;
  const out: string[] = [];
  const h = (title: string): void => {
    out.push('', s.bold(title));
  };
  out.push(s.bold(`haunted scan: ${input.file}`));
  out.push(`${scan.graph.nodes.length} nodes, ${scan.graph.edges.length} edges, ${scan.entryPoints.length} entry points, ${scan.attackPaths.length} attack paths`);

  h('Entry points');
  if (scan.entryPoints.length === 0) out.push('  none');
  for (const e of scan.entryPoints) out.push(`  - ${e.node} (${e.edgeKind}, ${e.confidence})`);

  const indexed = rankedPaths(scan);
  const { shown, hidden } = filterByMinRisk(indexed, input.minRisk);
  h(`Attack paths${shown.length > input.top ? ` (top ${input.top} of ${shown.length})` : ''}`);
  if (scan.attackPaths.length === 0) out.push('  No attack path from the internet to a crown jewel.');
  shown.slice(0, input.top).forEach(({ i }, n) => {
    const c = pathChangeOf(scan, i);
    const sev = c.severity === 'critical' ? s.red(c.severity) : s.yellow(c.severity);
    out.push(`  ${n + 1}. [${sev}] risk ${c.path.risk.score}  ${arrow(c.path.nodes)}`);
    out.push(s.dim(`     ${detectionText(c.detection)}`));
  });
  if (shown.length > input.top) out.push(`  ${shown.length - input.top} more not shown (use --top)`);
  if (input.minRisk !== undefined && hidden.length > 0) out.push(`  ${hiddenText(hidden.length, input.minRisk)}`);

  const choke = scan.chokePoints.edges[0];
  if (choke !== undefined) {
    h('Choke point');
    out.push(`  ${stepText(choke)}: ${choke.fix} (${choke.label})`);
  }

  if (scan.minimalFixSet.steps.length > 0) {
    h(`Minimal fix set (cost ${scan.minimalFixSet.cost})`);
    for (const st of scan.minimalFixSet.steps) out.push(`  - ${stepText(st)}: ${st.fix} (cost ${st.fixCost})`);
    const { fixes } = input;
    h('Fixes');
    if (fixes.error !== null) out.push(`  Fixes could not be proposed: ${fixes.error}`);
    for (const need of fixes.needs) out.push(`  needs a value: ${need}`);
    if (fixes.diff !== null) out.push(indent(fixes.diff, '  '));
    if (fixes.snippets !== null) out.push(indent(fixes.snippets, '  '));
    if (fixes.error === null && fixes.diff === null && fixes.snippets === null) out.push('  No fix could be generated for these steps; see the residual steps.');
    if (fixes.residual.length > 0) {
      h('Residual steps');
      for (const r of fixes.residual) {
        out.push(`  - ${r.key}: ${r.fix} (${r.why})`);
        for (const m of r.mitigations) out.push(`      ${m.kind}: ${m.text}`);
      }
    }
  }

  if (input.diagnostics.length > 0) {
    h('Diagnostics');
    for (const d of sortDiagnostics(input.diagnostics)) out.push(`  ${diagnosticLine(d)}`);
  }
  return `${out.join('\n')}\n`;
}

