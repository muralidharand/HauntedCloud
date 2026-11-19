/** The `scan` command core: file contents in, text and an exit code out. No fs, no process, no clock. */
import { loadPlanScan, renderSarif, sarifItemFromPath, shouldFail, withSourceEvidence, type FailOn } from '@hauntedcloud/engine';
import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from './exit-codes';
import { buildFixView } from './format/fixes';
import { renderHumanScan } from './format/human';
import { stableStringify } from './format/json';
import { renderMarkdownScan } from './format/markdown';
import { diagnosticLine, severitiesOf, sortDiagnostics } from './format/paths';
import type { Format } from './formats';
import type { InputFile } from './io';
import { PLAIN_STYLE, type Style } from './style';

export interface RunResult {
  stdout: string;
  /** Diagnostics and progress. */
  stderr: string;
  exitCode: number;
}

export interface RunScanOptions {
  format: Format;
  failOn: FailOn;
  minRisk?: number;
  top: number;
  style?: Style;
  /** Engine version for SARIF and markdown. */
  version: string;
}

export function runScan(plan: InputFile, tfFiles: readonly InputFile[], options: RunScanOptions): RunResult {
  const loaded = loadPlanScan({ label: plan.name, plan: plan.text, sourceFiles: tfFiles });
  if (!loaded.ok) {
    const lines = sortDiagnostics(loaded.diagnostics).map(diagnosticLine);
    return { stdout: '', stderr: `${lines.join('\n')}\n`, exitCode: EXIT_USAGE };
  }
  const { scan, diagnostics } = loaded;
  const fixes = buildFixView(loaded.remediation);
  const minRisk = options.minRisk;
  let stdout: string;
  let stderr = '';
  let items: ReturnType<typeof sarifItemFromPath>[] = [];
  switch (options.format) {
    case 'json':
      stdout = stableStringify({ scan, severities: severitiesOf(scan) });
      break;
    case 'markdown':
      stdout = renderMarkdownScan({ file: plan.name, scan, fixes, top: options.top, version: options.version, ...(minRisk === undefined ? {} : { minRisk }) });
      break;
    case 'sarif':
      items = scan.attackPaths.map((p) => withSourceEvidence(sarifItemFromPath(p), tfFiles));
      stdout = renderSarif(items, { version: options.version, ...(minRisk === undefined ? {} : { minRisk }) });
      break;
    default:
      stdout = renderHumanScan({
        file: plan.name,
        scan,
        fixes,
        diagnostics,
        top: options.top,
        style: options.style ?? PLAIN_STYLE,
        ...(minRisk === undefined ? {} : { minRisk }),
      });
  }
  if (options.format !== 'human' && diagnostics.length > 0) {
    stderr = `${sortDiagnostics(diagnostics).map(diagnosticLine).join('\n')}\n`;
  }
  const unlocated = items.filter((i) => i.evidence.length === 0).length;
  if (unlocated > 0) {
    stderr += `note: ${unlocated} of ${items.length} SARIF result${items.length === 1 ? '' : 's'} ${unlocated === 1 ? 'has' : 'have'} no location (no file or line is known; give --tf to locate them).\n`
  }
  const fail = shouldFail(options.failOn, { kind: 'scan', scan }, minRisk);
  return { stdout, stderr, exitCode: fail ? EXIT_FAIL : EXIT_OK };
}
