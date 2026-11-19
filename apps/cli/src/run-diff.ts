/** The `diff` command core: file contents in, text and an exit code out. No fs, no process, no clock. */
import {
  diffScans,
  loadPlanScan,
  PLAIN_VOCABULARY,
  renderComment,
  renderSarif,
  sarifItemFromChange,
  shouldFail,
  stepKey,
  type Diagnostic,
  type FailOn,
  type FixSection,
  type PathChange,
} from '@hauntedcloud/engine';
import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from './exit-codes';
import { renderHumanDiff } from './format/diff-human';
import { buildFixViewForSteps, type FixView } from './format/fixes';
import { stableStringify } from './format/json';
import { diagnosticLine, severitiesOf, sortDiagnostics } from './format/paths';
import type { Format } from './formats';
import type { InputFile } from './io';
import type { RunResult } from './run-scan';
import { PLAIN_STYLE, type Style } from './style';

export interface RunDiffOptions {
  format: Format;
  failOn: FailOn;
  minRisk?: number;
  /** `--no-marker`: leave the sticky-comment marker out of `--markdown`. */
  marker?: boolean;
  style?: Style;
  /** Engine version for SARIF and markdown. */
  version: string;
}

/** Fix sections for `renderComment`: a diff when `.tf` files were given, snippets otherwise. */
function fixSections(fixes: FixView): FixSection[] {
  const out: FixSection[] = [];
  const needs = fixes.needs.map((n) => `Needs a value: ${n}`).join('\n\n');
  const prefix = needs === '' ? '' : `${needs}\n\n`;
  if (fixes.diff !== null) out.push({ title: 'Fix for the new paths (diff)', body: `${prefix}\`\`\`\`diff\n${fixes.diff.trimEnd()}\n\`\`\`\`` });
  if (fixes.snippets !== null) out.push({ title: 'Fix for the new paths (snippets)', body: `${fixes.diff === null ? prefix : ''}\`\`\`\`diff\n${fixes.snippets.trimEnd()}\n\`\`\`\`` });
  return out;
}

const fail = (diagnostics: readonly Diagnostic[], which: string): RunResult => ({
  stdout: '',
  stderr: `${sortDiagnostics(diagnostics).map((d) => diagnosticLine({ ...d, message: `${which}: ${d.message}` })).join('\n')}\n`,
  exitCode: EXIT_USAGE,
});

/** Step keys of the new paths, as the remediation `choke` selection names them (`from>to>kind`). */
function newPathStepKeys(changes: readonly PathChange[]): Set<string> {
  const keys = new Set<string>();
  for (const c of changes) {
    c.path.edgeKinds.forEach((kind, i) => keys.add(stepKey({ from: c.path.nodes[i] as string, to: c.path.nodes[i + 1] as string, kind })));
  }
  return keys;
}

export function runDiff(base: InputFile, head: InputFile, headTfFiles: readonly InputFile[], options: RunDiffOptions): RunResult {
  const loadedBase = loadPlanScan({ label: base.name, plan: base.text });
  if (!loadedBase.ok) return fail(loadedBase.diagnostics, `--base ${base.name}`);
  const loadedHead = loadPlanScan({ label: head.name, plan: head.text, sourceFiles: headTfFiles });
  if (!loadedHead.ok) return fail(loadedHead.diagnostics, `--head ${head.name}`);

  const report = diffScans(loadedBase.scan, loadedHead.scan);
  const minRisk = options.minRisk;
  const wanted = newPathStepKeys(report.newPaths);
  const fixKeys = loadedHead.scan.minimalFixSet.steps.map((s) => stepKey(s)).filter((k) => wanted.has(k));
  const fixes = buildFixViewForSteps(loadedHead.remediation, fixKeys);
  const diagnostics = [...loadedBase.diagnostics, ...loadedHead.diagnostics];

  let stdout: string;
  switch (options.format) {
    case 'json':
      stdout = stableStringify({
        base: { scan: loadedBase.scan, severities: severitiesOf(loadedBase.scan) },
        head: { scan: loadedHead.scan, severities: severitiesOf(loadedHead.scan) },
        report,
      });
      break;
    case 'markdown':
      stdout = `${renderComment(report, {
        vocabulary: PLAIN_VOCABULARY,
        fixes: fixSections(fixes),
        marker: options.marker !== false,
        version: options.version,
        ...(minRisk === undefined ? {} : { minRisk }),
      }).trimEnd()}\n`;
      break;
    case 'sarif':
      stdout = renderSarif(report.newPaths.map(sarifItemFromChange), { version: options.version, ...(minRisk === undefined ? {} : { minRisk }) });
      break;
    default:
      stdout = renderHumanDiff({
        base: base.name,
        head: head.name,
        report,
        fixes,
        diagnostics,
        style: options.style ?? PLAIN_STYLE,
        ...(minRisk === undefined ? {} : { minRisk }),
      });
  }
  const stderr = options.format !== 'human' && diagnostics.length > 0 ? `${sortDiagnostics(diagnostics).map(diagnosticLine).join('\n')}\n` : '';
  return { stdout, stderr, exitCode: shouldFail(options.failOn, { kind: 'diff', report }, minRisk) ? EXIT_FAIL : EXIT_OK };
}

