/**
 * Terraform plan JSON loader (`terraform show -json plan.out`).
 * Produces provider-neutral RawResource[]; knows the plan format, not security semantics.
 *
 * Facts about the format (checked against fixtures/haunted-houses/*\/plan.json) are in
 * .kiro/steering/iac-parsing.md ("Plan JSON facts"). In short:
 *  - attributes computed from another resource are ABSENT from planned values and marked in
 *    `after_unknown`; their origin is only in `configuration` `references`;
 *  - sensitive values are flagged in `sensitive_values` and are replaced here by { redacted: true };
 *  - policies are already resolved JSON strings.
 *
 * Never throws on input data. No Node-only APIs.
 */
import { compareStrings, looksLikeNodeId } from '../graph/ids';
import type { SourceRef } from '../graph/model';
import type { ResourceSource, ResourceSourceResult, SourceError } from '../graph/resource';
import type { SkippedSummary } from './aws/mapper';
import type { EdgeSources } from './aws/sources';
import { safeJsonParse } from './limits';
import { mapAndLink, sortDiagnostics, type MapAndLinkOptions } from './map-and-link';
import {
  isRedacted,
  isUnknown,
  type ParserOptions,
  type RawResource,
  type RawValue,
  type Redacted,
  type Unknown,
} from './types';

export const PLAN_SOURCE_ID = 'terraform-plan';
export const SUPPORTED_PLAN_MAJOR = 1;
export const MAX_PLAN_RESOURCES = 50_000;

export interface PlanFile {
  name: string;
  /** JSON text or an already-parsed object. */
  content: string | object;
}

export interface PlanInput {
  files: PlanFile[];
}

export interface PlanLoadResult {
  resources: RawResource[];
  errors: SourceError[];
}

type Json = unknown;
type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

const join = (path: string, key: string | number): string => (path === '' ? String(key) : `${path}.${key}`);

/** Removes every `[...]` instance key: `module.x[0].aws_a.b["k"]` -> `module.x.aws_a.b`. */
const stripIndexes = (address: string): string => address.replace(/\[(?:"(?:[^"\\]|\\.)*"|[^\]]*)\]/g, '');

// ---------------------------------------------------------------------------
// Value ingestion
// ---------------------------------------------------------------------------

/**
 * Copy a JSON value into a RawValue. A plan can contain an object that merely LOOKS like a
 * sentinel ({"unknown": true}); such keys are renamed so input data can never forge Unknown/Redacted.
 */
function ingest(value: Json): RawValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(ingest);
  if (isRec(value)) {
    const out: Record<string, RawValue> = {};
    for (const key of Object.keys(value)) {
      const forged = (key === 'unknown' || key === 'redacted') && value[key] === true;
      setOwn(out, forged ? `$${key}` : key, ingest(value[key]));
    }
    return out;
  }
  return null;
}

type Maker = (path: string, target: RawValue | undefined) => RawValue | undefined;

/**
 * Overlay a boolean mask (`after_unknown`, `sensitive_values`) onto a value. A `true` leaf is
 * replaced by `make(...)`; arrays are aligned by index; absent containers are created only when
 * something inside them changes.
 */
function overlay(target: RawValue | undefined, mask: Json, path: string, make: Maker): RawValue | undefined {
  if (mask === true) return make(path, target);

  if (Array.isArray(mask)) {
    if (target !== undefined && !Array.isArray(target)) return target;
    const base = target as RawValue[] | undefined;
    const length = Math.max(base?.length ?? 0, mask.length);
    const out: RawValue[] = [];
    let changed = false;
    for (let i = 0; i < length; i++) {
      const before = base?.[i];
      const after = mask[i] === undefined ? before : overlay(before, mask[i], join(path, i), make);
      if (after !== before) changed = true;
      out.push(after ?? null);
    }
    return target === undefined && !changed ? undefined : out;
  }

  if (isRec(mask)) {
    if (target !== undefined && (typeof target !== 'object' || target === null || Array.isArray(target) || isUnknown(target) || isRedacted(target))) {
      return target;
    }
    const base = (target ?? {}) as Record<string, RawValue>;
    const out: Record<string, RawValue> = {};
    for (const key of Object.keys(base)) setOwn(out, key, base[key]);
    let changed = false;
    for (const key of Object.keys(mask)) {
      const before = Object.prototype.hasOwnProperty.call(out, key) ? out[key] : undefined;
      const after = overlay(before, mask[key], join(path, key), make);
      if (after !== undefined && after !== before) {
        setOwn(out, key, after);
        changed = true;
      }
    }
    return target === undefined && !changed ? undefined : out;
  }

  return target;
}

// ---------------------------------------------------------------------------
// Configuration references
// ---------------------------------------------------------------------------

/** attribute path -> raw reference strings, from one resource's `expressions`. */
function collectReferences(expressions: Json): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (path: string, refs: unknown[]): void => {
    const strings = refs.filter((r): r is string => typeof r === 'string');
    if (strings.length > 0) out.set(path, [...(out.get(path) ?? []), ...strings]);
  };
  const walk = (expr: Json, path: string): void => {
    if (Array.isArray(expr)) {
      expr.forEach((el, i) => walk(el, join(path, i)));
    } else if (isRec(expr)) {
      if (Array.isArray(expr.references)) add(path, expr.references);
      if ('constant_value' in expr || Array.isArray(expr.references)) return;
      for (const key of Object.keys(expr)) walk(expr[key], join(path, key));
    }
  };
  if (isRec(expressions)) for (const key of Object.keys(expressions)) walk(expressions[key], key);
  return out;
}

/** Data source types that are ignored with no warning (they generate a value and have no security meaning). */
const QUIET_DATA_TYPES: ReadonlySet<string> = new Set(['aws_secretsmanager_random_password']);

/**
 * The reference kept on a redacted value: the address only. A data source reference is cut to
 * `data.<type>.<name>` (the attribute suffix is dropped); another reference is kept as written.
 */
function redactedRefOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!raw.startsWith('data.')) return raw;
  const parts = raw.split('.');
  return parts.length >= 3 ? parts.slice(0, 3).join('.') : raw;
}

const NON_RESOURCE_ROOTS = new Set(['var', 'local', 'data', 'module', 'each', 'count', 'path', 'terraform', 'self']);
const REFERENCE_HEAD = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_-]+)(\[(?:"(?:[^"\\]|\\.)*"|[^\]]*)\])?/;

// ---------------------------------------------------------------------------
// Plan walking
// ---------------------------------------------------------------------------

interface PlannedResource {
  address: string;
  type: string;
  values: Rec;
  sensitive: Json;
}

function collectPlanned(module: Json, out: PlannedResource[], dataTypes: Set<string>, depth = 0): void {
  if (!isRec(module) || depth > 50) return;
  if (Array.isArray(module.resources)) {
    for (const r of module.resources) {
      if (!isRec(r) || typeof r.address !== 'string') continue;
      const type = typeof r.type === 'string' ? r.type : r.address.replace(/^.*\./, '');
      if (r.mode === 'data') {
        dataTypes.add(type);
        continue;
      }
      out.push({
        address: r.address,
        type,
        values: isRec(r.values) ? r.values : {},
        sensitive: r.sensitive_values,
      });
    }
  }
  if (Array.isArray(module.child_modules)) for (const child of module.child_modules) collectPlanned(child, out, dataTypes, depth + 1);
}

interface ConfigResource {
  expressions: Json;
  providerKey: string;
}

function collectConfig(module: Json, prefix: string, out: Map<string, ConfigResource>, depth = 0): void {
  if (!isRec(module) || depth > 50) return;
  if (Array.isArray(module.resources)) {
    for (const r of module.resources) {
      if (!isRec(r) || typeof r.address !== 'string' || r.mode === 'data') continue;
      out.set(prefix + r.address, {
        expressions: r.expressions,
        providerKey: typeof r.provider_config_key === 'string' ? r.provider_config_key : 'aws',
      });
    }
  }
  if (isRec(module.module_calls)) {
    for (const name of Object.keys(module.module_calls)) {
      const call = module.module_calls[name];
      if (isRec(call)) collectConfig(call.module, `${prefix}module.${name}.`, out, depth + 1);
    }
  }
}

function pathPrefixOf(configAddress: string): string {
  const m = /^((?:module\.[^.]+\.)*)/.exec(configAddress);
  return m?.[1] ?? '';
}

// ---------------------------------------------------------------------------
// Public loader
// ---------------------------------------------------------------------------

function isValidSource(v: unknown): v is SourceRef {
  return isRec(v) && typeof v.file === 'string' && typeof v.line === 'number' && Number.isInteger(v.line) && v.line >= 0;
}

/** Load RawResource[] from one or more plan JSON files. Never throws. */
export function loadPlanResources(input: PlanInput, options: ParserOptions = {}): PlanLoadResult {
  const errors: SourceError[] = [];
  const resources: RawResource[] = [];

  if (!isRec(input) || !Array.isArray((input as Rec).files)) {
    errors.push({ source: PLAN_SOURCE_ID, message: 'input must be { files: [{ name, content }] }', severity: 'error' });
    return { resources, errors };
  }

  const label = options.sourceLabel ? `${options.sourceLabel}/` : '';
  const lineIndex = options.lineIndex;

  for (const file of input.files as unknown[]) {
    const name = isRec(file) && typeof file.name === 'string' ? file.name : '(unnamed)';
    const report = (message: string, severity: 'error' | 'warning' = 'error'): void => {
      errors.push({ source: PLAN_SOURCE_ID, message, file: name, severity });
    };
    if (!isRec(file) || !('content' in file)) {
      report('file must be { name, content }');
      continue;
    }

    const parsed = safeJsonParse(file.content);
    if (!parsed.ok) {
      report(`not a readable plan: ${parsed.message}`);
      continue;
    }
    const plan = parsed.value;
    if (!isRec(plan)) {
      report('not a Terraform plan: the document must be a JSON object');
      continue;
    }
    if (plan.format_version === undefined) {
      report('not a Terraform plan: "format_version" is missing');
      continue;
    }
    if (plan.planned_values === undefined && plan.resource_changes === undefined && plan.configuration === undefined) {
      report('not a Terraform plan: none of "planned_values", "resource_changes" or "configuration" is present');
      continue;
    }
    const major = typeof plan.format_version === 'string' ? Number.parseInt(plan.format_version, 10) : Number.NaN;
    if (!Number.isFinite(major)) {
      report(`unrecognised format_version ${JSON.stringify(plan.format_version)}; parsing anyway`, 'warning');
    } else if (major > SUPPORTED_PLAN_MAJOR) {
      report(`plan format_version ${String(plan.format_version)} is newer than the supported major version ${SUPPORTED_PLAN_MAJOR}; parsing anyway`, 'warning');
    }
    if (plan.errored === true) report('the plan reports errored: true; the result may be incomplete', 'warning');

    // Planned resources, data-source types to ignore.
    const planned: PlannedResource[] = [];
    const dataTypes = new Set<string>();
    if (isRec(plan.planned_values)) collectPlanned(plan.planned_values.root_module, planned, dataTypes);

    // resource_changes: masks and delete-only actions.
    const unknownMask = new Map<string, Json>();
    const sensitiveMask = new Map<string, Json>();
    const deleteOnly = new Set<string>();
    if (Array.isArray(plan.resource_changes)) {
      for (const rc of plan.resource_changes) {
        if (!isRec(rc) || typeof rc.address !== 'string') continue;
        if (rc.mode === 'data') {
          if (typeof rc.type === 'string') dataTypes.add(rc.type);
          continue;
        }
        const change = isRec(rc.change) ? rc.change : {};
        if (Array.isArray(change.actions) && change.actions.length === 1 && change.actions[0] === 'delete') deleteOnly.add(rc.address);
        if (change.after_unknown !== undefined) unknownMask.set(rc.address, change.after_unknown);
        if (change.after_sensitive !== undefined) sensitiveMask.set(rc.address, change.after_sensitive);
      }
    }
    for (const type of [...dataTypes].sort(compareStrings)) {
      if (QUIET_DATA_TYPES.has(type)) continue;
      report(`data source type "${type}" is ignored (data sources are not read from plans)`, 'warning');
    }

    // configuration: expressions and provider regions.
    const config = new Map<string, ConfigResource>();
    if (isRec(plan.configuration)) collectConfig(plan.configuration.root_module, '', config);
    const providerConfig = isRec(plan.configuration) && isRec(plan.configuration.provider_config) ? plan.configuration.provider_config : {};

    const live = planned.filter((p) => !deleteOnly.has(p.address));
    if (live.length > MAX_PLAN_RESOURCES) {
      report(`plan has ${live.length} resources, above the limit of ${MAX_PLAN_RESOURCES}`);
      continue;
    }

    // Index for reference resolution: index-stripped address -> instance addresses.
    const instances = new Map<string, string[]>();
    for (const p of live) {
      const base = stripIndexes(p.address);
      instances.set(base, [...(instances.get(base) ?? []), p.address]);
    }
    const resolve = (rawRef: string, modulePrefix: string): string[] => {
      const m = REFERENCE_HEAD.exec(rawRef);
      if (!m || NON_RESOURCE_ROOTS.has(m[1] as string)) return [];
      const found = instances.get(`${modulePrefix}${m[1]}.${m[2]}`);
      if (!found) return [];
      if (m[3] !== undefined) {
        const exact = found.filter((a) => a.endsWith(m[3] as string));
        if (exact.length > 0) return exact;
      }
      return found;
    };

    for (const p of live) {
      const cfg = config.get(stripIndexes(p.address));
      const modulePrefix = pathPrefixOf(stripIndexes(p.address));

      // Resolved references per attribute path (computed once per resource).
      const rawRefMap = cfg ? collectReferences(cfg.expressions) : new Map<string, string[]>();
      const refs: Record<string, string[]> = {};
      for (const [path, rawRefs] of rawRefMap) {
        const addresses = [...new Set(rawRefs.flatMap((r) => resolve(r, modulePrefix)))].sort(compareStrings);
        if (addresses.length > 0) setOwn(refs, path, addresses);
      }
      const rawFirstRef = (path: string): string | undefined => rawRefMap.get(path)?.[0];
      const refsFor = (path: string): string[] => {
        for (let p2 = path; ; ) {
          if (Object.prototype.hasOwnProperty.call(refs, p2)) return refs[p2] ?? [];
          const cut = p2.lastIndexOf('.');
          if (cut < 0) return [];
          p2 = p2.slice(0, cut);
        }
      };

      // Attributes: values -> redact sensitive -> mark unknown.
      let attributes = ingest(p.values) as Record<string, RawValue>;
      const redact: Maker = (path, target) => {
        if (target === undefined || target === null) return target;
        const ref = redactedRefOf(rawFirstRef(path));
        return ref === undefined ? ({ redacted: true } satisfies Redacted) : ({ redacted: true, ref } satisfies Redacted);
      };
      for (const mask of [p.sensitive, sensitiveMask.get(p.address)]) {
        const next = overlay(attributes, mask, '', redact);
        if (next !== undefined && typeof next === 'object' && !Array.isArray(next)) attributes = next as Record<string, RawValue>;
      }
      const markUnknown: Maker = (path) =>
        ({ unknown: true, ref: rawFirstRef(path) ?? path, refs: refsFor(path).map((a) => label + a) }) satisfies Unknown;
      const withUnknown = overlay(attributes, unknownMask.get(p.address), '', markUnknown);
      if (withUnknown !== undefined && typeof withUnknown === 'object' && !Array.isArray(withUnknown)) {
        attributes = withUnknown as Record<string, RawValue>;
      }

      const region = (() => {
        const entry = providerConfig[cfg?.providerKey ?? 'aws'];
        if (!isRec(entry) || !isRec(entry.expressions) || !isRec(entry.expressions.region)) return undefined;
        const constant = entry.expressions.region.constant_value;
        return typeof constant === 'string' ? constant : undefined;
      })();

      const providerVersion = (() => {
        const entry = providerConfig[cfg?.providerKey ?? 'aws'];
        return isRec(entry) && typeof entry.version_constraint === 'string' && entry.version_constraint !== '' ? entry.version_constraint : undefined;
      })();
      const located = lineIndex?.[p.address];
      const raw: RawResource = {
        address: label + p.address,
        awsType: p.type,
        attributes,
        refs: Object.fromEntries(
          Object.entries(refs).map(([path, addresses]) => [path, addresses.map((a) => label + a)]),
        ),
        source: isValidSource(located) ? { file: located.file, line: located.line } : { file: name, line: 0 },
      };
      if (region !== undefined) raw.providerRegion = region;
      if (providerVersion !== undefined) raw.providerVersion = providerVersion;
      resources.push(raw);
    }
  }

  resources.sort((a, b) => compareStrings(a.address, b.address));
  errors.sort(
    (a, b) => compareStrings(a.file ?? '', b.file ?? '') || compareStrings(a.severity ?? 'error', b.severity ?? 'error') || compareStrings(a.message, b.message),
  );
  return { resources, errors };
}

// ---------------------------------------------------------------------------
// ResourceSource: loader + mapAndLink
// ---------------------------------------------------------------------------

/** Input of `terraformPlanSource.load`: plan files plus the parser options. */
export type PlanSourceInput = PlanInput & ParserOptions;

export interface PlanSourceResult extends ResourceSourceResult {
  /** Resources that were not mapped: unsupported types (warned about) and context-only types (silent). */
  skipped: SkippedSummary;
  /**
   * What the remediation code needs to propose and prove fixes: the raw resources the loader produced, the edge sources
   * recorded by the linker, and the options `mapAndLink` ran with (so a re-scan of a patched copy is comparable).
   * Absent when loading failed. Additive: nothing else reads it.
   */
  remediation?: { raw: RawResource[]; edgeSources: EdgeSources; findingSources: EdgeSources; mapOptions: MapAndLinkOptions };
}

const NO_SKIPPED: SkippedSummary = Object.freeze({ unsupported: {}, context: {} }) as SkippedSummary;

/** An exception is a bug, not bad input: report it without echoing any value, and carry on. */
function internalError(where: string, err: unknown, file?: string): SourceError {
  const kind = err instanceof Error ? err.name : typeof err;
  return {
    source: PLAN_SOURCE_ID,
    message: `internal error while ${where} (${kind}); please report this as a bug`,
    ...(file === undefined ? {} : { file }),
    severity: 'error',
  };
}

/**
 * Terraform plan JSON as a `ResourceSource`: reads each plan file, then maps and links all the
 * resources together. Never throws. Unlike a plain loader it:
 *  - validates `sourceLabel` (a label that would make an address look like a node id is ignored);
 *  - reports address collisions between files (both resources are kept, so the GraphBuilder
 *    still rejects the input with DUPLICATE_ADDRESS; use `sourceLabel` to keep stacks apart);
 *  - turns an unexpected exception into one error Diagnostic instead of losing the whole result.
 */
export const terraformPlanSource = {
  id: PLAN_SOURCE_ID,
  load(input: PlanSourceInput): PlanSourceResult {
    const errors: SourceError[] = [];

    if (!isRec(input) || !Array.isArray((input as Rec).files)) {
      try {
        errors.push(...loadPlanResources(input as PlanInput).errors);
      } catch (err) {
        errors.push(internalError('reading the input', err));
      }
      return { resources: [], errors: sortDiagnostics(errors), skipped: NO_SKIPPED };
    }

    // Options.
    const options: ParserOptions = {};
    const label = (input as Rec).sourceLabel;
    if (label !== undefined) {
      if (typeof label !== 'string' || label.length === 0 || looksLikeNodeId(`${label}/x`)) {
        errors.push({ source: PLAN_SOURCE_ID, message: 'option sourceLabel must be a non-empty string that does not look like a node id; ignored', severity: 'error' });
      } else {
        options.sourceLabel = label;
      }
    }
    if (typeof input.accountId === 'string') options.accountId = input.accountId;
    if (isRec(input.lineIndex)) options.lineIndex = input.lineIndex as Record<string, SourceRef>;

    // Load every file on its own, so one failure costs only that file.
    const raws: RawResource[] = [];
    const firstSeenIn = new Map<string, string>();
    (input.files as unknown[]).forEach((file, index) => {
      const name = isRec(file) && typeof file.name === 'string' ? file.name : `(file ${index})`;
      try {
        const loaded = loadPlanResources({ files: [file as PlanFile] }, options);
        errors.push(...loaded.errors);
        for (const raw of loaded.resources) {
          const earlier = firstSeenIn.get(raw.address);
          if (earlier === undefined) {
            firstSeenIn.set(raw.address, name);
          } else {
            errors.push({
              source: PLAN_SOURCE_ID,
              message: `Address collision: "${raw.address}" is defined by both "${earlier}" and "${name}". Use the sourceLabel option to prefix addresses per stack.`,
              file: name,
              severity: 'error',
            });
          }
          raws.push(raw);
        }
      } catch (err) {
        errors.push(internalError('reading a plan file', err, name));
      }
    });

    // Map and link.
    try {
      const mapOptions: MapAndLinkOptions = { sourceId: PLAN_SOURCE_ID, ...(options.accountId === undefined ? {} : { accountId: options.accountId }) };
      const result = mapAndLink(raws, mapOptions);
      errors.push(...result.errors);
      return {
        resources: result.resources,
        errors: sortDiagnostics(errors),
        skipped: result.skipped,
        remediation: { raw: [...raws].sort((a, b) => compareStrings(a.address, b.address)), edgeSources: result.edgeSources, findingSources: result.findingSources, mapOptions },
      };
    } catch (err) {
      errors.push(internalError('mapping resources', err));
      return { resources: [], errors: sortDiagnostics(errors), skipped: NO_SKIPPED };
    }
  },
} satisfies ResourceSource<PlanSourceInput>;
