/**
 * Plan text to scan: terraformPlanSource.load -> scan -> remediation context.
 * The one pipeline the web app, the CLI and the action share. Pure and synchronous, no file access.
 * It never throws and it keeps no reference to the raw plan text.
 */
import { GraphBuildError } from '../graph/errors';
import type { SourceError } from '../graph/resource';
import type { RequiredAccess } from '../graph/model';
import { scan } from '../scan';
import type { AnalyzedScanResult } from '../analysis/types';
import { terraformPlanSource } from '../parsers/terraform-plan';
import { MAX_FILE_BYTES } from '../parsers/limits';
import type { SkippedSummary } from '../parsers/aws/mapper';
import type { RawResource } from '../parsers/types';
import { buildRemediationContext, type RemediationContext } from '../remediation';

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  /** `input`: the input was refused before parsing (too large). */
  origin: 'input' | 'parser' | 'build';
  message: string;
  file?: string;
  /** Omitted when the line is unknown (0 or absent). */
  line?: number;
  /** GraphBuildError code or build warning code such as MISSING_TARGET. */
  code?: string;
}

export interface LoadPlanInput {
  /** File name used in diagnostics and evidence. */
  label: string;
  /** plan.json text or the parsed object. */
  plan: string | object;
  /** `.tf` texts with names. Not parsed here; kept for the remediation context. */
  sourceFiles?: ReadonlyArray<{ name: string; text: string }>;
  requiredAccess?: readonly RequiredAccess[];
  /** Default: the scan default (5). */
  kPathsPerJewel?: number;
}

export type LoadPlanResult =
  | {
      ok: true;
      scan: AnalyzedScanResult;
      /** The raw resources the plan loader produced. */
      resources: RawResource[];
      /** Parser diagnostics followed by build warnings, in engine order. */
      diagnostics: Diagnostic[];
      skipped: SkippedSummary;
      /** What the engine needs to propose and prove fixes; null when the plan has none. */
      remediation: RemediationContext | null;
    }
  | { ok: false; diagnostics: Diagnostic[] };

const NO_SKIPPED: SkippedSummary = { unsupported: {}, context: {} };

function fromSourceError(e: SourceError): Diagnostic {
  const d: Diagnostic = {
    severity: e.severity === 'warning' || e.severity === 'info' ? e.severity : 'error',
    origin: 'parser',
    message: e.message,
  };
  if (e.code !== undefined) d.code = e.code;
  if (e.file !== undefined) d.file = e.file;
  if (e.line !== undefined && e.line > 0) d.line = e.line;
  return d;
}

function failure(origin: Diagnostic['origin'], message: string, extra: Partial<Diagnostic> = {}): LoadPlanResult {
  return { ok: false, diagnostics: [{ severity: 'error', origin, message, ...extra }] };
}

/** Load a Terraform plan into a scan. Never throws. */
export function loadPlanScan(input: LoadPlanInput): LoadPlanResult {
  const { label, plan } = input;
  if (typeof plan === 'string' && plan.length > MAX_FILE_BYTES) {
    return failure('input', `The file is larger than the limit of ${MAX_FILE_BYTES / (1024 * 1024)} MB and was not read.`, { file: label });
  }

  let loaded: ReturnType<typeof terraformPlanSource.load>;
  try {
    loaded = terraformPlanSource.load({ files: [{ name: label, content: plan }] });
  } catch (err) {
    return failure('parser', `internal error while reading the plan (${err instanceof Error ? err.name : typeof err})`, { file: label });
  }

  const parserDiagnostics = loaded.errors.map(fromSourceError);
  const hasError = parserDiagnostics.some((d) => d.severity === 'error');
  if (hasError && loaded.resources.length === 0) return { ok: false, diagnostics: parserDiagnostics };

  let result: AnalyzedScanResult;
  try {
    result = scan({
      resources: loaded.resources,
      requiredAccess: [...(input.requiredAccess ?? [])],
      ...(input.kPathsPerJewel === undefined ? {} : { options: { kPathsPerJewel: input.kPathsPerJewel } }),
    });
  } catch (err) {
    if (err instanceof GraphBuildError) {
      // GraphBuildError messages start with "<CODE>: "; show the code separately.
      const message = err.message.startsWith(`${err.code}: `) ? err.message.slice(err.code.length + 2) : err.message;
      return { ok: false, diagnostics: [...parserDiagnostics, { severity: 'error', origin: 'build', message, code: err.code }] };
    }
    return failure('build', `internal error while building the graph (${err instanceof Error ? err.name : typeof err})`);
  }

  const buildDiagnostics: Diagnostic[] = result.meta.warnings.map((w) => ({
    severity: 'warning',
    origin: 'build',
    message: w.message,
    code: w.code,
    file: w.address,
  }));

  return {
    ok: true,
    scan: result,
    resources: loaded.remediation?.raw ?? [],
    diagnostics: [...parserDiagnostics, ...buildDiagnostics],
    skipped: loaded.skipped ?? NO_SKIPPED,
    remediation:
      loaded.remediation === undefined
        ? null
        : buildRemediationContext({ ...loaded.remediation, scan: result, sourceFiles: [...(input.sourceFiles ?? [])] }),
  };
}
