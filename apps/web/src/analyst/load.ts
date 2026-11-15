/**
 * The in-browser load pipeline: plan JSON -> parser -> scan -> engine basics -> ScanSession.
 * Pure and synchronous. It never throws and it keeps no reference to the raw plan.
 * No security logic lives here: this file only calls engine functions and copies fields.
 */
import {
  GraphBuildError,
  buildRemediationContext,
  hopDistances,
  listCrownJewels,
  listEntryPoints,
  scan,
  terraformPlanSource,
  type AnalyzedScanResult,
  type ChokeStep,
  type RemediationContext,
  type RequiredAccess,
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
  /** Engine output, untouched (graph, attack paths, choke points, minimal fix set). */
  result: AnalyzedScanResult;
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
  /**
   * Lookup tables over the engine's own lists, built only by indexing (no analysis):
   * edge id (the engine's edgeKey) -> the choke point step that lists it, from result.chokePoints.edges.
   */
  chokeByEdgeId: ReadonlyMap<string, ChokeStep>;
  /** Edge ids of every step of result.minimalFixSet. */
  fixSetEdgeIds: ReadonlySet<string>;
  /** The engine step (a choke point or a step of the minimal fix set) that lists each edge id: what the Fix action starts from. */
  fixStepByEdgeId: ReadonlyMap<string, ChokeStep>;
  /** What the engine needs to propose and prove fixes. In memory only; null when the plan has none. */
  remediation: RemediationContext | null;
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

/** Index the engine's choke point steps by each of their edge ids. Copies; computes nothing. */
function indexChokeSteps(steps: readonly ChokeStep[]): Map<string, ChokeStep> {
  const byId = new Map<string, ChokeStep>();
  for (const step of steps) for (const id of step.edgeIds) byId.set(id, step);
  return byId;
}

export interface LoadOptions {
  /** Access the workloads need (`ScanInput.requiredAccess`); the minimal fix set never cuts it. */
  requiredAccess?: readonly RequiredAccess[];
  /** The Terraform text fixes are written against; without it every fix is a snippet. */
  sourceFiles?: ReadonlyArray<{ name: string; text: string }>;
}

/** Load a Terraform plan (JSON text or an already parsed object) into a ScanSession. Never throws. */
export function loadPlan(label: string, content: string | object, options: LoadOptions = {}): LoadOutcome {
  let loaded: ReturnType<typeof terraformPlanSource.load>;
  try {
    loaded = terraformPlanSource.load({ files: [{ name: label, content }] });
  } catch (err) {
    return failure('parser', `internal error while reading the plan (${err instanceof Error ? err.name : typeof err})`, { file: label });
  }

  const parserDiagnostics = loaded.errors.map(fromSourceError);
  const hasError = parserDiagnostics.some((d) => d.severity === 'error');
  if (hasError && loaded.resources.length === 0) return { ok: false, diagnostics: parserDiagnostics };

  let result: AnalyzedScanResult;
  try {
    result = scan({ resources: loaded.resources, requiredAccess: [...(options.requiredAccess ?? [])] });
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
      chokeByEdgeId: indexChokeSteps(result.chokePoints.edges),
      fixSetEdgeIds: new Set(result.minimalFixSet.steps.flatMap((s) => s.edgeIds)),
      fixStepByEdgeId: indexChokeSteps([...result.chokePoints.edges, ...result.minimalFixSet.steps]),
      remediation:
        loaded.remediation === undefined
          ? null
          : buildRemediationContext({ ...loaded.remediation, scan: result, sourceFiles: [...(options.sourceFiles ?? [])] }),
    },
  };
}
