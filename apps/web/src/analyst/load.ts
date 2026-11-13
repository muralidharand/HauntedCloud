/**
 * The in-browser load pipeline: plan JSON -> parser -> scan -> engine basics -> ScanSession.
 * Pure and synchronous. It never throws and it keeps no reference to the raw plan.
 * No security logic lives here: this file only calls engine functions and copies fields.
 */
import {
  GraphBuildError,
  hopDistances,
  listCrownJewels,
  listEntryPoints,
  scan,
  terraformPlanSource,
  type ScanResult,
  type SkippedSummary,
  type SourceError,
} from '@hauntedcloud/engine';

export type UiDiagnostic = {
  severity: 'error' | 'warning' | 'info';
  origin: 'upload' | 'parser' | 'build';
  message: string;
  file?: string;
  /** Omitted when the line is unknown (0 or absent). */
  line?: number;
  /** GraphBuildError code or build warning code such as MISSING_TARGET. */
  code?: string;
};

export type ScanSession = {
  /** House name or uploaded file name. */
  label: string;
  /** Engine output, untouched. */
  result: ScanResult;
  /** Parser diagnostics followed by build warnings, in engine order. */
  diagnostics: UiDiagnostic[];
  /** Engine output, untouched. */
  skipped: SkippedSummary;
  /** From listEntryPoints. */
  entryPoints: ReadonlySet<string>;
  /** From listCrownJewels(graph, result.crownJewelPins). */
  crownJewels: ReadonlySet<string>;
  /** From hopDistances: fewest-edge distance from `internet`; unreachable nodes are absent. */
  hops: ReadonlyMap<string, number>;
};

export type LoadOutcome = { ok: true; session: ScanSession } | { ok: false; diagnostics: UiDiagnostic[] };

const NO_SKIPPED: SkippedSummary = { unsupported: {}, context: {} };

function fromSourceError(e: SourceError): UiDiagnostic {
  const d: UiDiagnostic = {
    severity: e.severity === 'warning' ? 'warning' : 'error',
    origin: 'parser',
    message: e.message,
  };
  if (e.file !== undefined) d.file = e.file;
  if (e.line !== undefined && e.line > 0) d.line = e.line;
  return d;
}

function failure(origin: UiDiagnostic['origin'], message: string, extra: Partial<UiDiagnostic> = {}): LoadOutcome {
  return { ok: false, diagnostics: [{ severity: 'error', origin, message, ...extra }] };
}

/** Load a Terraform plan (JSON text or an already parsed object) into a ScanSession. Never throws. */
export function loadPlan(label: string, content: string | object): LoadOutcome {
  let loaded: ReturnType<typeof terraformPlanSource.load>;
  try {
    loaded = terraformPlanSource.load({ files: [{ name: label, content }] });
  } catch (err) {
    return failure('parser', `internal error while reading the plan (${err instanceof Error ? err.name : typeof err})`, { file: label });
  }

  const parserDiagnostics = loaded.errors.map(fromSourceError);
  const hasError = parserDiagnostics.some((d) => d.severity === 'error');
  if (hasError && loaded.resources.length === 0) return { ok: false, diagnostics: parserDiagnostics };

  let result: ScanResult;
  try {
    result = scan({ resources: loaded.resources });
  } catch (err) {
    if (err instanceof GraphBuildError) {
      // GraphBuildError messages start with "<CODE>: "; show the code separately.
      const message = err.message.startsWith(`${err.code}: `) ? err.message.slice(err.code.length + 2) : err.message;
      return { ok: false, diagnostics: [...parserDiagnostics, { severity: 'error', origin: 'build', message, code: err.code }] };
    }
    return failure('build', `internal error while building the graph (${err instanceof Error ? err.name : typeof err})`);
  }

  const buildDiagnostics: UiDiagnostic[] = result.meta.warnings.map((w) => ({
    severity: 'warning',
    origin: 'build',
    message: w.message,
    code: w.code,
    file: w.address,
  }));

  return {
    ok: true,
    session: {
      label,
      result,
      diagnostics: [...parserDiagnostics, ...buildDiagnostics],
      skipped: loaded.skipped ?? NO_SKIPPED,
      entryPoints: new Set(listEntryPoints(result.graph)),
      crownJewels: new Set(listCrownJewels(result.graph, result.crownJewelPins)),
      hops: hopDistances(result.graph),
    },
  };
}
