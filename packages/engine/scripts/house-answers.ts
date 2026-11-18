// Shared by `scripts/snapshots.ts` and `test/analysis/houses-paths.test.ts`: scan a haunted house and
// render its answer key. Reads files, so it lives outside `src` (the engine itself never touches `fs`).
//
// The engine owns five fields of expected.json: entryPoints, crownJewels, attackPaths, chokePoints and
// minimalFixSet. Everything else (house, difficulty, requiredAccess, notes, ...) is never rewritten, and
// the "fix" text of an edge that is already in the key is kept (it is written by people, not the engine).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scan, terraformPlanSource, type AnalyzedScanResult, type EdgeKind } from '../src/index';

export const HOUSES_DIR = fileURLToPath(new URL('../../../fixtures/haunted-houses/', import.meta.url));

export interface KeyEdge {
  from: string;
  to: string;
  kind: string;
  closesPaths: string[];
  fixCost: number;
  fix: string;
}

export interface EngineFields {
  entryPoints: Array<{ node: string; edgeKind: string }>;
  crownJewels: string[];
  attackPaths: Array<{ id: string; nodes: string[]; edgeKinds: string[]; totalWeight: number; logged: Array<boolean | null>; stealth: number; label: string | null }>;
  /** Edges that pass the listing rule (min(2, paths)), with the engine's fix text as a default. */
  chokePoints: KeyEdge[];
  minimalFixSet: KeyEdge[];
}

/** House directories (a directory that holds an expected.json), sorted by name. */
export function listHouses(): string[] {
  return readdirSync(HOUSES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => readdirSync(`${HOUSES_DIR}${name}`).includes('expected.json'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function readKeyText(house: string): string {
  return readFileSync(`${HOUSES_DIR}${house}/expected.json`, 'utf8');
}

/** Scan `plan.json` of a house with the public parser and `scan()` (default options). */
export function scanHouse(house: string): AnalyzedScanResult {
  const content = readFileSync(`${HOUSES_DIR}${house}/plan.json`, 'utf8');
  const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content }] });
  if (loaded.errors.length > 0) throw new Error(`${house}: parser diagnostics: ${loaded.errors.map((e) => e.message).join('; ')}`);
  // A house may declare access its workloads need (`requiredAccess` in expected.json); the fix set never cuts it.
  const key = JSON.parse(readKeyText(house)) as { requiredAccess?: Array<{ from: string; to: string; kind: EdgeKind }> };
  return scan({ resources: loaded.resources, requiredAccess: key.requiredAccess ?? [] });
}

const toKeyEdge = (e: { from: string; to: string; kind: string; closesPaths: readonly string[]; fixCost: number; fix: string }): KeyEdge => ({
  from: e.from,
  to: e.to,
  kind: e.kind,
  closesPaths: [...e.closesPaths],
  fixCost: e.fixCost,
  fix: e.fix,
});

/** The engine-owned fields in the shape of expected.json. */
export function engineFields(result: AnalyzedScanResult): EngineFields {
  return {
    entryPoints: result.entryPoints.map((e) => ({ node: e.node, edgeKind: e.edgeKind })),
    crownJewels: result.crownJewels.map((j) => j.node),
    attackPaths: result.attackPaths.map((p, i) => {
      const d = result.detection.paths[i];
      return {
        id: p.id,
        nodes: [...p.nodes],
        edgeKinds: [...p.edgeKinds],
        totalWeight: p.totalWeight,
        logged: p.steps.map((s) => s.logged),
        stealth: Math.round((d?.stealth ?? 0) * 100) / 100,
        label: d?.label ?? null,
      };
    }),
    chokePoints: result.chokePoints.edges.map(toKeyEdge),
    minimalFixSet: result.minimalFixSet.steps.map(toKeyEdge),
  };
}

/** Engine entries, with the written "fix" text of an edge that the existing key already lists. */
function keepFixText(existing: unknown, fresh: readonly KeyEdge[]): KeyEdge[] {
  const written = new Map<string, string>();
  const keyOf = (e: KeyEdge): string => `${e.from}>${e.to}>${e.kind}`;
  if (Array.isArray(existing)) for (const e of existing as KeyEdge[]) written.set(keyOf(e), e.fix);
  return fresh.map((e) => ({ ...e, fix: written.get(keyOf(e)) ?? e.fix }));
}

/**
 * The answer key text with ONLY the engine-owned fields replaced. Key order, every other field,
 * the 2-space indentation, the trailing newline and the line ending style are kept.
 */
export function renderKey(existingText: string, fields: EngineFields): string {
  const crlf = existingText.includes('\r\n');
  const key = JSON.parse(existingText) as Record<string, unknown>;
  key.entryPoints = fields.entryPoints;
  key.crownJewels = fields.crownJewels;
  key.attackPaths = fields.attackPaths;
  key.chokePoints = keepFixText(key.chokePoints, fields.chokePoints);
  key.minimalFixSet = keepFixText(key.minimalFixSet, fields.minimalFixSet);
  const text = `${JSON.stringify(key, null, 2)}\n`;
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}
