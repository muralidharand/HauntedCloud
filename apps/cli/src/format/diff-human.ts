/** Human-readable `diff` output. Plain text; colour only through the style object. */
import {
  detectionText,
  filterByMinRisk,
  hiddenText,
  nodeLabel,
  pathLabels,
  PR_FIX_TITLES,
  PLAIN_VOCABULARY,
  summaryLine,
  type ChangeReport,
  type Diagnostic,
  type PathChange,
  type PrFixes,
  type FixBundle,
  type StepChange,
} from '@hauntedcloud/engine';
import type { Style } from '../style';
import { diagnosticLine, sortDiagnostics } from './paths';

export interface HumanDiffInput {
  base: string;
  head: string;
  report: ChangeReport;
  fixes: PrFixes;
  diagnostics: readonly Diagnostic[];
  minRisk?: number;
  style: Style;
}

const arrow = (nodes: readonly string[]): string => pathLabels(nodes).join(' → ');
const indent = (text: string, pad: string): string =>
  text.trimEnd().split('\n').map((l) => (l === '' ? '' : `${pad}${l}`)).join('\n');

export function renderHumanDiff(input: HumanDiffInput): string {
  const { report, style: s } = input;
  const out: string[] = [];
  const h = (title: string): void => {
    out.push('', s.bold(title));
  };
  out.push(s.bold(`haunted diff: ${input.base} → ${input.head}`));
  out.push(summaryLine(report, PLAIN_VOCABULARY));
  const list = (title: string, ids: readonly string[]): void => {
    if (ids.length === 0) return;
    h(title);
    for (const id of ids) out.push(`  - ${id}`);
  };
  list('New entry points', report.newEntryPoints.map(nodeLabel));
  list('Crown jewels newly reachable', report.newlyReachableJewels.map(nodeLabel));

  let hiddenCount = 0;
  const paths = (title: string, changes: readonly PathChange[]): void => {
    const { shown, hidden } = filterByMinRisk(changes.map((c) => ({ ...c, risk: c.path.risk })), input.minRisk);
    hiddenCount += hidden.length;
    if (shown.length === 0) return;
    h(title);
    shown.forEach((c, n) => {
      const sev = c.severity === 'critical' ? s.red(c.severity) : s.yellow(c.severity);
      out.push(`  ${n + 1}. [${sev}] risk ${c.path.risk.score}  ${arrow(c.path.nodes)}`);
      out.push(s.dim(`     ${detectionText(c.detection)}`));
    });
  };
  paths('New attack paths', report.newPaths);
  paths('Closed attack paths', report.closedPaths);
  if (input.minRisk !== undefined && hiddenCount > 0) out.push('', `  ${hiddenText(hiddenCount, input.minRisk)}`);

  list('Entry points closed', report.closedEntryPoints.map(nodeLabel));
  list('Crown jewels no longer reachable', report.noLongerReachableJewels.map(nodeLabel));

  const steps = (step: StepChange, text: string): string => {
    const where = step.evidence.line >= 1 ? ` (${step.evidence.file}:${step.evidence.line})` : step.evidence.file === '' ? '' : ` (${step.evidence.file})`;
    return `  - ${step.from} → ${step.to} (${step.kind}) ${text}${where}`;
  };
  if (report.silencedSteps.length + report.restoredSteps.length > 0) {
    h('Detection changes');
    for (const st of report.silencedSteps) out.push(steps(st, 'became silent'));
    for (const st of report.restoredSteps) out.push(steps(st, 'is logged again'));
  }

  const { fixes } = input;
  const bundle = (title: string, b: FixBundle | null): void => {
    if (b === null) return;
    h(title);
    for (const need of b.needs) out.push(`  needs a value: ${need}`);
    if (b.diff !== null) out.push(indent(b.diff, '  '));
    if (b.snippets !== null) out.push(indent(b.snippets, '  '));
    if (b.residual.length > 0) {
      out.push('', s.bold('Residual steps'));
      for (const r of b.residual) {
        out.push(`  - ${r.key}: ${r.fix} (${r.why})`);
        for (const m of r.mitigations) out.push(`      ${m.kind}: ${m.text}`);
      }
    }
  };
  if (fixes.error !== null) {
    h('Fixes for the new paths');
    out.push(`  Fixes could not be proposed: ${fixes.error}`);
  }
  if (fixes.mode === 'change') {
    bundle(PR_FIX_TITLES.change, fixes.primary);
    bundle(PR_FIX_TITLES.existing, fixes.secondary);
  } else bundle('Fixes for the new paths', fixes.primary);
  if (input.diagnostics.length > 0) {
    h('Diagnostics');
    for (const d of sortDiagnostics(input.diagnostics)) out.push(`  ${diagnosticLine(d)}`);
  }
  return `${out.join('\n')}\n`;
}
