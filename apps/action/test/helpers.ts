import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AttackPath, ChangeReport, PathChange } from '@hauntedcloud/engine';
import type { GithubClient, GithubComment } from '../src/github';
import type { Host } from '../src/main';

export const REPO = join(__dirname, '..', '..', '..');
export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
export const housePlan = (house: string): string => join(REPO, 'fixtures', 'haunted-houses', house, 'plan.json');

const EMPTY_COUNTS = { newEntryPoints: 0, closedEntryPoints: 0, newPaths: 0, closedPaths: 0, newlyReachableJewels: 0, silencedSteps: 0, restoredSteps: 0 };

export interface MadePath {
  nodes: string[];
  score?: number;
  conditional?: boolean;
}

export function makePath(spec: MadePath, index = 0): AttackPath {
  const kinds = spec.nodes.slice(1).map((_, i) => (i === 0 ? 'network' : i === spec.nodes.length - 2 ? 'read' : 'runs-as'));
  return {
    id: `P${index + 1}`,
    jewel: spec.nodes[spec.nodes.length - 1] as string,
    entryPoint: spec.nodes[1] as string,
    nodes: spec.nodes,
    edgeKinds: kinds as AttackPath['edgeKinds'],
    steps: kinds.map((kind, i) => ({
      from: spec.nodes[i] as string,
      to: spec.nodes[i + 1] as string,
      kind,
      technique: 'T1190',
      weight: 1,
      confidence: 'certain' as const,
      evidence: { file: 'main.tf', line: 10 + i, statement: 's' },
      logged: null,
      edges: [],
    })) as AttackPath['steps'],
    totalWeight: kinds.length,
    rankWeight: kinds.length,
    confidence: spec.conditional === true ? 'conditional' : 'certain',
    risk: { exposure: 1, exploitability: 1, impact: 1, score: spec.score ?? 80 },
  };
}

export function makeChange(spec: MadePath, index = 0, detection: PathChange['detection'] = null): PathChange {
  const path = makePath(spec, index);
  return {
    key: path.nodes.join('>'),
    path,
    severity: path.confidence === 'certain' ? 'critical' : 'high',
    detection,
    evidence: path.steps.map((s, step) => ({ step, file: s.evidence.file, line: s.evidence.line })),
    newSteps: [0],
  };
}

export function makeReport(newPaths: PathChange[] = [], closedPaths: PathChange[] = [], extra: Partial<ChangeReport> = {}): ChangeReport {
  const r: ChangeReport = {
    version: 1,
    newEntryPoints: [],
    closedEntryPoints: [],
    newlyReachableJewels: [],
    noLongerReachableJewels: [],
    newPaths,
    closedPaths,
    keptPathCount: 0,
    silencedSteps: [],
    restoredSteps: [],
    addedEdges: [],
    removedEdges: [],
    requiredAccessChanged: [],
    kPathsPerJewel: 5,
    counts: { ...EMPTY_COUNTS },
    ...extra,
  };
  r.counts = {
    ...r.counts,
    newPaths: newPaths.length,
    closedPaths: closedPaths.length,
    newEntryPoints: r.newEntryPoints.length,
    closedEntryPoints: r.closedEntryPoints.length,
    newlyReachableJewels: r.newlyReachableJewels.length,
    silencedSteps: r.silencedSteps.length,
    restoredSteps: r.restoredSteps.length,
  };
  return r;
}

/** An in-memory GitHub client that records its calls. Comments are `{ id, body, createdAt }`. */
export class MockClient implements GithubClient {
  calls: string[] = [];
  nextId = 1000;
  constructor(
    public comments: GithubComment[] = [],
    private failWith: { on: 'list' | 'create' | 'update'; status: number } | null = null,
  ) {}
  private maybeFail(on: 'list' | 'create' | 'update'): void {
    if (this.failWith?.on === on) throw Object.assign(new Error(`HTTP ${this.failWith.status}`), { status: this.failWith.status });
  }
  async listComments(_pr: number, page: number): Promise<GithubComment[]> {
    this.calls.push(`list:${page}`);
    this.maybeFail('list');
    return this.comments.slice((page - 1) * 100, page * 100);
  }
  async createComment(_pr: number, body: string): Promise<{ id: number }> {
    this.calls.push('create');
    this.maybeFail('create');
    const id = this.nextId++;
    this.comments.push({ id, body, createdAt: `2026-01-01T00:00:${String(this.comments.length % 60).padStart(2, '0')}Z` });
    return { id };
  }
  async updateComment(id: number, body: string): Promise<void> {
    this.calls.push(`update:${id}`);
    this.maybeFail('update');
    const c = this.comments.find((x) => x.id === id);
    if (c) c.body = body;
  }
}

export interface Recorded {
  host: Host;
  outputs: Record<string, string>;
  failed: string[];
  notices: string[];
  stdout: string[];
  summary: string[];
  clientCalls: { created: number };
}

/** A host with inputs from a map, a mock client and recorded outputs. */
export function recordingHost(inputs: Record<string, string>, opts: { cwd?: string; pr?: number | null; client?: MockClient; env?: Record<string, string> } = {}): Recorded & { client: MockClient } {
  const client = opts.client ?? new MockClient();
  const rec = { outputs: {} as Record<string, string>, failed: [] as string[], notices: [] as string[], stdout: [] as string[], summary: [] as string[], clientCalls: { created: 0 } };
  const host: Host = {
    read: (name) => inputs[name] ?? '',
    env: opts.env ?? {},
    cwd: opts.cwd ?? REPO,
    setOutput: (n, v) => void (rec.outputs[n] = v),
    setFailed: (m) => void rec.failed.push(m),
    info: () => undefined,
    notice: (m) => void rec.notices.push(m),
    stdout: (t) => void rec.stdout.push(t),
    summary: (m) => (rec.summary.push(m), true),
    pullRequest: () => (opts.pr === undefined ? 42 : opts.pr),
    client: () => (rec.clientCalls.created++, client),
  };
  return { host, ...rec, client };
}

export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'action-test-'));
export const writeTemp = (dir: string, name: string, text: string): string => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};
export const readText = (p: string): string => readFileSync(p, 'utf8');
