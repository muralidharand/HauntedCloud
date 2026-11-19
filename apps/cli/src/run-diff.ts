/** The `diff` command core: file contents in, text and an exit code out. No fs, no process, no clock. */
import {
  diffScans,
  loadPlanScan,
  PLAIN_VOCABULARY,
  renderComment,
  renderSarif,
  sarifItemFromChange,
  shouldFail,
  buildPrFixes,
  prFixSections,
  withSourceEvidence,
  type Diagnostic,
  type FailOn,
} from '@hauntedcloud/engine';
import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from './exit-codes';
import { renderHumanDiff } from './format/diff-human';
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

const fail = (diagnostics: readonly Diagnostic[], which: string): RunResult => ({
  stdout: '',
  stderr: `${sortDiagnostics(diagnostics).map((d) => diagnosticLine({ ...d, message: `${which}: ${d.message}` })).join('\n')}\n`,
  exitCode: EXIT_USAGE,
});

export function runDiff(base: InputFile, head: InputFile, headTfFiles: readonly InputFile[], options: RunDiffOptions): RunResult {
  const loadedBase = loadPlanScan({ label: base.name, plan: base.text });
  if (!loadedBase.ok) return fail(loadedBase.diagnostics, `--base ${base.name}`);
  const loadedHead = loadPlanScan({ label: head.name, plan: head.text, sourceFiles: headTfFiles });
  if (!loadedHead.ok) return fail(loadedHead.diagnostics, `--head ${head.name}`);

  const report = diffScans(loadedBase.scan, loadedHead.scan);
  const minRisk = options.minRisk;
  const fixes = buildPrFixes(loadedHead.remediation, report, loadedHead.scan.minimalFixSet.steps);
  const diagnostics = [...loadedBase.diagnostics, ...loadedHead.diagnostics];

  let stdout: string;
  let sarifNote = '';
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
        fixes: prFixSections(fixes),
        marker: options.marker !== false,
        version: options.version,
        ...(minRisk === undefined ? {} : { minRisk }),
      }).trimEnd()}\n`;
      break;
    case 'sarif': {
      const items = report.newPaths.map((c) => withSourceEvidence(sarifItemFromChange(c), headTfFiles));
      const unlocated = items.filter((i) => i.evidence.length === 0).length;
      if (unlocated > 0) sarifNote = `note: ${unlocated} of ${items.length} SARIF result${items.length === 1 ? '' : 's'} ${unlocated === 1 ? 'has' : 'have'} no location (no file or line is known; give --tf to locate them).\n`;
      stdout = renderSarif(items, { version: options.version, ...(minRisk === undefined ? {} : { minRisk }) });
      break;
    }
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
  const stderr = sarifNote + (options.format !== 'human' && diagnostics.length > 0 ? `${sortDiagnostics(diagnostics).map(diagnosticLine).join('\n')}\n` : '');
  return { stdout, stderr, exitCode: shouldFail(options.failOn, { kind: 'diff', report }, minRisk) ? EXIT_FAIL : EXIT_OK };
}

