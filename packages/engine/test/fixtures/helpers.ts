// Helpers for the haunted-house fixture consistency test.
// They read files and check answer keys. They use no engine code, no Terraform and no network.
// Rules are defined in .kiro/steering/haunted-houses.md; the shape is fixtures/haunted-houses/expected.schema.json.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
export type HouseName = (typeof HOUSES)[number];

export const WARNING = 'INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY';
export const NODE_TYPES = ['entry', 'compute', 'identity', 'policy', 'data', 'secret', 'ai', 'logging'] as const;

const HOUSES_DIR = fileURLToPath(new URL('../../../../fixtures/haunted-houses/', import.meta.url));

export interface EdgeRef {
  from: string;
  to: string;
  kind: string;
}
export interface EdgeFix extends EdgeRef {
  closesPaths: string[];
  fixCost: number;
  fix: string;
}
export interface AttackPath {
  id: string;
  nodes: string[];
  edgeKinds: string[];
  totalWeight: number;
  /** Per step, aligned with edgeKinds: true, false or null (detection-coverage.md). */
  logged: Array<boolean | null>;
  /** Silent steps over all steps, 2 decimals. */
  stealth: number;
  label: 'silent end to end' | 'visibility unknown' | 'partly visible' | null;
}

/** The label rule of haunted-houses.md ("Detection coverage per path"), from the per-step values. */
export function labelOf(logged: ReadonlyArray<boolean | null>): AttackPath['label'] {
  if (logged.every((v) => v === false)) return 'silent end to end';
  if (logged.includes(null) && !logged.includes(true)) return 'visibility unknown';
  return logged.includes(true) && !logged.every((v) => v === true) ? 'partly visible' : null;
}

/** Silent steps over all steps, rounded to 2 decimals. */
export const stealthOf = (logged: ReadonlyArray<boolean | null>): number => Math.round((logged.filter((v) => v === false).length / logged.length) * 100) / 100;
export interface AnswerKey {
  house: string;
  difficulty: string;
  entryPoints: { node: string; edgeKind: string }[];
  crownJewels: string[];
  attackPaths: AttackPath[];
  chokePoints: EdgeFix[];
  minimalFixSet: EdgeFix[];
  /** Optional: access the workloads need; the fix set never cuts it (haunted-houses.md). */
  requiredAccess?: EdgeRef[];
  /** Optional (lantern-traps): hand-derived decoy suggestions for residual steps (haunted-houses.md). */
  decoySuggestions?: DecoySuggestionKey[];
  notes: string[];
}
export interface DetectionMetricsKey {
  firstLoggedStep: number | null;
  firstAlertedStep: number | null;
}
export interface DecoySuggestionKey {
  step: string;
  kind: string;
  holder: string;
  name: string;
  decoyNode: string;
  status: string;
  paths: {
    id: string;
    decoyRoute: string[];
    loggedRoute: Array<boolean | null>;
    before: DetectionMetricsKey;
    after: DetectionMetricsKey;
  }[];
}
export interface PlanResource {
  address: string;
  type: string;
  change: { actions: string[]; after: Record<string, unknown> | null };
}
export interface Plan {
  format_version: string;
  terraform_version: string;
  planned_values: { root_module: { resources: { address: string }[] } };
  resource_changes: PlanResource[];
  configuration: { root_module: { resources: { address: string }[] } };
  [key: string]: unknown;
}

export interface House {
  name: HouseName;
  mainTf: string;
  readme: string;
  expectedText: string;
  expected: AnswerKey;
  plan: Plan;
}

export function readHouse(name: HouseName): House {
  const read = (file: string) => readFileSync(`${HOUSES_DIR}${name}/${file}`, 'utf8');
  const expectedText = read('expected.json');
  return {
    name,
    mainTf: read('main.tf'),
    readme: read('README.md'),
    expectedText,
    expected: JSON.parse(expectedText) as AnswerKey,
    plan: JSON.parse(read('plan.json')) as Plan,
  };
}

export function readSchema(): object {
  return JSON.parse(readFileSync(`${HOUSES_DIR}expected.schema.json`, 'utf8')) as object;
}

/** Code-unit comparison (never localeCompare). */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Index access that fails loudly (the project uses noUncheckedIndexedAccess). */
export function at<T>(list: readonly T[], index: number): T {
  const v = list[index < 0 ? list.length + index : index];
  if (v === undefined) throw new Error(`index ${index} out of range (length ${list.length})`);
  return v;
}

export const edgeKey = (e: EdgeRef): string => `${e.from}>${e.to}>${e.kind}`;

export function tfAddresses(mainTf: string): string[] {
  const out: string[] = [];
  for (const m of mainTf.matchAll(/^resource\s+"([a-z0-9_]+)"\s+"([A-Za-z0-9_-]+)"/gm)) out.push(`${m[1]}.${m[2]}`);
  return out.sort(cmp);
}

export function planAddresses(plan: Plan) {
  const sorted = (list: { address: string }[]) => list.map((r) => r.address).sort(cmp);
  return {
    planned: sorted(plan.planned_values.root_module.resources),
    changes: sorted(plan.resource_changes),
    configuration: sorted(plan.configuration.root_module.resources),
  };
}

/** Resource address of a node ID ("data:aws_s3_bucket.x" -> "aws_s3_bucket.x"); undefined for "internet". */
export function addressOf(nodeId: string): string | undefined {
  return nodeId === 'internet' ? undefined : nodeId.slice(nodeId.indexOf(':') + 1);
}

export function pathEdges(p: AttackPath): EdgeRef[] {
  return p.edgeKinds.map((kind, i) => ({ from: at(p.nodes, i), to: at(p.nodes, i + 1), kind }));
}

/** Map of edge key -> sorted IDs of the paths that use it. */
export function edgeClosures(paths: AttackPath[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of paths) {
    for (const e of pathEdges(p)) {
      const k = edgeKey(e);
      out.set(k, [...(out.get(k) ?? []), p.id]);
    }
  }
  for (const [k, ids] of out) out.set(k, [...new Set(ids)].sort(cmp));
  return out;
}

/** True when the edge set hits (closes) every path, where each path is a set of edge keys. */
export function hitsAll(edgeSet: Iterable<string>, paths: Set<string>[]): boolean {
  const chosen = new Set(edgeSet);
  return paths.every((p) => [...p].some((e) => chosen.has(e)));
}

function* combinations<T>(items: T[], k: number, start = 0, prefix: T[] = []): Generator<T[]> {
  if (prefix.length === k) {
    yield [...prefix];
    return;
  }
  for (let i = start; i < items.length; i++) {
    prefix.push(at(items, i));
    yield* combinations(items, k, i + 1, prefix);
    prefix.pop();
  }
}

/** Smallest edge sets (all of minimum size) that close every path. Brute force; houses are small. */
export function minimumHittingSets(paths: Set<string>[]): string[][] {
  const edges = [...new Set(paths.flatMap((p) => [...p]))].sort(cmp);
  for (let k = 1; k <= edges.length; k++) {
    const found: string[][] = [];
    for (const combo of combinations(edges, k)) if (hitsAll(combo, paths)) found.push(combo);
    if (found.length > 0) return found;
  }
  return [];
}

function dedupe(list: string[]): boolean {
  return new Set(list).size === list.length;
}

function sortedAsc(list: string[]): boolean {
  return list.every((v, i) => i === 0 || cmp(at(list, i - 1), v) <= 0);
}

export interface KeyContext {
  /** Resource addresses present in main.tf and plan.json. */
  addresses: Set<string>;
}

/** All rules that JSON Schema cannot express. Returns a list of human-readable errors (empty = valid). */
export function checkAnswerKey(key: AnswerKey, ctx: KeyContext): string[] {
  const errors: string[] = [];
  const paths = key.attackPaths;
  const jewels = new Set(key.crownJewels);

  // Node references: type prefix and address exist.
  const allNodes = new Set<string>([
    ...key.entryPoints.map((e) => e.node),
    ...key.crownJewels,
    ...paths.flatMap((p) => p.nodes),
    ...[...key.chokePoints, ...key.minimalFixSet].flatMap((e) => [e.from, e.to]),
  ]);
  for (const n of allNodes) {
    if (n === 'internet') continue;
    const type = n.slice(0, n.indexOf(':'));
    if (!(NODE_TYPES as readonly string[]).includes(type)) errors.push(`node ${n}: unknown type "${type}"`);
    const address = addressOf(n) as string;
    if (!ctx.addresses.has(address)) errors.push(`node ${n}: address ${address} is not in main.tf / plan.json`);
  }

  // Sorting of entry points and crown jewels.
  if (!sortedAsc(key.entryPoints.map((e) => e.node))) errors.push('entryPoints are not sorted by node ID');
  if (!sortedAsc(key.crownJewels)) errors.push('crownJewels are not sorted');
  if (!dedupe(key.crownJewels)) errors.push('crownJewels contain duplicates');

  // Path invariants.
  for (const p of paths) {
    if (p.nodes[0] !== 'internet') errors.push(`${p.id}: does not start at internet`);
    if (!jewels.has(at(p.nodes, -1))) errors.push(`${p.id}: does not end at a listed crown jewel`);
    if (!dedupe(p.nodes)) errors.push(`${p.id}: repeats a node`);
    if (p.edgeKinds.length !== p.nodes.length - 1) errors.push(`${p.id}: edgeKinds.length must be nodes.length - 1`);
    if (p.logged.length !== p.edgeKinds.length) errors.push(`${p.id}: logged.length must equal edgeKinds.length`);
    else {
      if (p.stealth !== stealthOf(p.logged)) errors.push(`${p.id}: stealth ${p.stealth} is not silent steps / steps (${stealthOf(p.logged)})`);
      if (p.label !== labelOf(p.logged)) errors.push(`${p.id}: label ${String(p.label)} does not follow the rule (${String(labelOf(p.logged))})`);
    }
  }
  if (!dedupe(paths.map((p) => p.id))) errors.push('attack path IDs are not unique');
  paths.forEach((p, i) => {
    if (p.id !== `P${i + 1}`) errors.push(`path at index ${i} has id ${p.id}, expected P${i + 1}`);
  });
  for (let i = 1; i < paths.length; i++) {
    const a = at(paths, i - 1);
    const b = at(paths, i);
    const order = a.totalWeight - b.totalWeight || cmp(a.nodes.join('>'), b.nodes.join('>'));
    if (order > 0) errors.push(`paths ${a.id} and ${b.id} are out of order (weight, then joined node IDs)`);
  }
  const reached = new Set(paths.map((p) => at(p.nodes, -1)));
  for (const j of jewels) if (!reached.has(j)) errors.push(`crown jewel ${j} is not the end of any path`);

  // Entry points: every path starts at a listed entry point with the same edge kind.
  const entryKinds = new Map(key.entryPoints.map((e) => [e.node, e.edgeKind]));
  for (const p of paths) {
    if (entryKinds.get(at(p.nodes, 1)) !== at(p.edgeKinds, 0)) {
      errors.push(
        `${p.id}: first hop to ${at(p.nodes, 1)} is not a listed entry point with edge kind ${at(p.edgeKinds, 0)}`,
      );
    }
  }

  // Choke points: derived from the paths alone.
  const closures = edgeClosures(paths);
  const threshold = Math.min(2, paths.length);
  const expectedChoke = [...closures.entries()].filter(([, ids]) => ids.length >= threshold).map(([k]) => k);
  const listedChoke = key.chokePoints.map(edgeKey);
  if ([...expectedChoke].sort(cmp).join('|') !== [...listedChoke].sort(cmp).join('|')) {
    errors.push(`chokePoints must list exactly the edges closing >= ${threshold} paths`);
  }
  for (const e of [...key.chokePoints, ...key.minimalFixSet]) {
    const actual = closures.get(edgeKey(e));
    if (!actual) errors.push(`${edgeKey(e)}: edge is not on any path`);
    else if (actual.join(',') !== e.closesPaths.join(',')) {
      errors.push(`${edgeKey(e)}: closesPaths ${e.closesPaths.join(',')} should be ${actual.join(',')}`);
    }
  }
  for (let i = 1; i < key.chokePoints.length; i++) {
    const a = at(key.chokePoints, i - 1);
    const b = at(key.chokePoints, i);
    const order =
      b.closesPaths.length - a.closesPaths.length || a.fixCost - b.fixCost || cmp(edgeKey(a), edgeKey(b));
    if (order > 0) errors.push(`chokePoints ${edgeKey(a)} and ${edgeKey(b)} are out of order`);
  }
  // The same edge must carry the same cost in both lists.
  const costs = new Map<string, number>();
  for (const e of [...key.chokePoints, ...key.minimalFixSet]) {
    const k = edgeKey(e);
    if (costs.has(k) && costs.get(k) !== e.fixCost) errors.push(`${k}: fixCost differs between lists`);
    costs.set(k, e.fixCost);
  }

  // Minimal fix set (haunted-houses.md): closes all listed paths, never cuts required access, and has the
  // lowest total fixCost; then the fewest edges; then the smallest sorted key list. Brute force over the
  // edges of the listed paths that have a recorded cost (the key records no cost for any other edge).
  const pathSets = paths.map((p) => new Set(pathEdges(p).map(edgeKey)));
  const fixKeys = key.minimalFixSet.map(edgeKey);
  const required = new Set((key.requiredAccess ?? []).map(edgeKey));
  if (!sortedAsc(fixKeys)) errors.push('minimalFixSet is not sorted by from>to>kind');
  if (!hitsAll(fixKeys, pathSets)) errors.push('minimalFixSet does not close every path');
  for (const k of fixKeys) if (required.has(k)) errors.push(`${k}: minimalFixSet cuts required access`);
  const candidates = [...new Set(pathSets.flatMap((s) => [...s]))].filter((k) => costs.has(k) && !required.has(k)).sort(cmp);
  if (candidates.length > 20) {
    errors.push(`too many priced edges (${candidates.length}) to check the minimal fix set by brute force`);
  } else {
    let best: string[] | undefined;
    let bestCost = Infinity;
    for (let mask = 1; mask < 1 << candidates.length; mask++) {
      const set = candidates.filter((_, i) => (mask >> i) & 1);
      if (!hitsAll(set, pathSets)) continue;
      const cost = set.reduce((sum, k) => sum + (costs.get(k) ?? 0), 0);
      const better = best === undefined || cost < bestCost || (cost === bestCost && (set.length < best.length || (set.length === best.length && cmp(set.join('|'), best.join('|')) < 0)));
      if (better) {
        best = set;
        bestCost = cost;
      }
    }
    if (best !== undefined && best.join('|') !== [...fixKeys].sort(cmp).join('|')) {
      errors.push(`minimalFixSet is not the cheapest set that closes every path (expected ${best.join(', ')}, cost ${bestCost})`);
    }
  }
  return errors;
}

/** Tag rule from graph-model.md: tag key or value contains pii, customer or secret (case-insensitive). */
export const SENSITIVE_TAG = /pii|customer|secret/i;

export function resourcesWithSensitiveTags(plan: Plan): string[] {
  const out: string[] = [];
  for (const r of plan.resource_changes) {
    const tags = (r.change.after?.tags ?? {}) as Record<string, string>;
    if (Object.entries(tags).some(([k, v]) => SENSITIVE_TAG.test(k) || SENSITIVE_TAG.test(String(v)))) out.push(r.address);
  }
  return out.sort(cmp);
}

// Same patterns as scripts/secret-scan.mjs (keep in sync). That script is the repository-wide check.
export const ALLOWED_FAKE_KEYS = [/AKIAEXAMPLE[A-Z0-9]*/g, /AKIAIOSFODNN7EXAMPLE/g];
export const SECRET_PATTERNS = [
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
];

export function secretHits(text: string): string[] {
  let cleaned = text;
  for (const a of ALLOWED_FAKE_KEYS) cleaned = cleaned.replace(a, '');
  return SECRET_PATTERNS.flatMap((re) => [...cleaned.matchAll(re)].map((m) => m[0]));
}
