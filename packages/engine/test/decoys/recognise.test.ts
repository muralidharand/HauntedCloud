import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GraphBuildError,
  blastRadius,
  buildGraph,
  listCrownJewels,
  listEntryPoints,
  loadPlanResources,
  mapAndLink,
  scan,
  type NormalizedResource,
  type ScanInput,
} from '../../src/index';
import { hopDistances } from '../../src/analysis/basics';

const decoyPlanText = readFileSync(fileURLToPath(new URL('../fixtures/decoys/secret-decoy-plan.json', import.meta.url)), 'utf8');
const SECRET = 'aws_secretsmanager_secret.decoy_secret_task';
const VERSION = 'aws_secretsmanager_secret_version.decoy_secret_task';

interface PlannedResource {
  address: string;
  values: { tags?: Record<string, string> };
}
interface ConfigResource {
  address: string;
  expressions: Record<string, unknown>;
}
interface DecoyPlan {
  planned_values: { root_module: { resources: PlannedResource[] } };
  configuration: { root_module: { resources: ConfigResource[] } };
}

/** The hand-written decoy plan, edited by `edit` before it is loaded. */
function loadDecoyPlan(edit: (plan: DecoyPlan) => void = () => undefined) {
  const plan = JSON.parse(decoyPlanText) as DecoyPlan;
  edit(plan);
  const { resources } = loadPlanResources({ files: [{ name: 'plan.json', content: JSON.stringify(plan) }] });
  return mapAndLink(resources);
}
const planResource = (plan: DecoyPlan, address: string): PlannedResource => {
  const found = plan.planned_values.root_module.resources.find((r) => r.address === address);
  if (found === undefined) throw new Error(`missing ${address}`);
  return found;
};
const find = (resources: readonly NormalizedResource[], address: string) => resources.find((r) => r.address === address);

describe('decoy recognition (tag and shape)', () => {
  it('marks a tagged secret with a generated value as a decoy with sensitivity 0 and one info diagnostic', () => {
    const result = loadDecoyPlan();
    const secret = find(result.resources, SECRET);
    expect(secret?.decoy).toBe(true);
    expect(secret?.sensitivity ?? 0).toBe(0);
    expect(result.errors.filter((e) => e.code === 'decoy-recognised')).toHaveLength(1);
    expect(result.errors.filter((e) => e.severity === 'warning')).toEqual([]);
  });

  it('keeps a tagged secret with a literal value as a normal resource and warns (decoy-shape-mismatch)', () => {
    const result = loadDecoyPlan((plan) => {
      const cfg = plan.configuration.root_module.resources.find((r) => r.address === VERSION);
      if (cfg === undefined) throw new Error('missing version');
      cfg.expressions['secret_string'] = { constant_value: 'EXAMPLE-literal' };
    });
    const secret = find(result.resources, SECRET);
    expect(secret?.decoy).toBeUndefined();
    expect(secret?.sensitivity).toBe(0.9);
    expect(result.errors.filter((e) => e.code === 'decoy-recognised')).toEqual([]);
    expect(result.errors.filter((e) => e.code === 'decoy-shape-mismatch')).toHaveLength(1);
  });

  it('treats a tagged secret with no version as a mismatch, and an untagged generated secret as an ordinary secret', () => {
    const noVersion = loadDecoyPlan((plan) => {
      plan.planned_values.root_module.resources = plan.planned_values.root_module.resources.filter((r) => r.address !== VERSION);
    });
    expect(find(noVersion.resources, SECRET)?.decoy).toBeUndefined();
    expect(noVersion.errors.some((e) => e.code === 'decoy-shape-mismatch')).toBe(true);

    const untagged = loadDecoyPlan((plan) => {
      planResource(plan, SECRET).values.tags = {};
    });
    expect(find(untagged.resources, SECRET)?.decoy).toBeUndefined();
    expect(find(untagged.resources, SECRET)?.sensitivity).toBe(0.9);
    expect(untagged.errors.some((e) => e.code?.startsWith('decoy'))).toBe(false);
  });

  it('exempts a decoy from the sensitivity rule whatever its name or tags (prod and pii)', () => {
    const result = loadDecoyPlan((plan) => {
      planResource(plan, SECRET).values.tags = { 'hauntedcloud:decoy': 'true', environment: 'prod', data: 'pii customer secret' };
    });
    const secret = find(result.resources, SECRET);
    expect(secret?.decoy).toBe(true);
    expect(secret?.sensitivity ?? 0).toBe(0);
    expect(secret?.name).toBe('lab/prod/db-admin-backup');
  });

  it('never exempts a tagged resource of another shape', () => {
    const result = loadDecoyPlan((plan) => {
      planResource(plan, 'aws_sns_topic.decoy_secret_task_alerts').values.tags = { 'hauntedcloud:decoy': 'true', pii: 'yes' };
    });
    expect(find(result.resources, 'aws_sns_topic.decoy_secret_task_alerts')?.decoy).toBeUndefined();
  });
});

const evidence = (statement: string) => ({ file: 'in-memory.tf', line: 1, statement });
const res = (address: string, type: NormalizedResource['type'], extra: Partial<NormalizedResource> = {}): NormalizedResource => ({
  address,
  type,
  subtype: 'test',
  name: address,
  source: { file: 'in-memory.tf', line: 1 },
  ...extra,
});

/** internet -> entry -> compute -> identity -> secret (crown jewel), optionally identity -> decoy. */
function world(withDecoy: boolean): NormalizedResource[] {
  const resources: NormalizedResource[] = [
    res('aws_lb.web', 'entry', { fromInternet: [{ kind: 'network', evidence: evidence('world-open') }], relationships: [{ to: 'aws_instance.app', kind: 'network', evidence: evidence('lb') }] }),
    res('aws_instance.app', 'compute', { relationships: [{ to: 'aws_iam_role.app', kind: 'runs-as', evidence: evidence('profile') }] }),
    res('aws_iam_role.app', 'identity', {
      relationships: [
        { to: 'aws_secretsmanager_secret.real', kind: 'read', evidence: evidence('policy') },
        ...(withDecoy ? [{ to: 'aws_secretsmanager_secret.decoy', kind: 'read' as const, evidence: evidence('decoy policy') }] : []),
      ],
    }),
    res('aws_secretsmanager_secret.real', 'secret', { sensitivity: 0.9 }),
  ];
  if (withDecoy) resources.push(res('aws_secretsmanager_secret.decoy', 'secret', { decoy: true }));
  return resources;
}
const scanInput = (resources: NormalizedResource[], extra: Partial<ScanInput> = {}): ScanInput => ({ resources, ...extra });

describe('decoy nodes in the graph builder', () => {
  it('writes decoy: true on the node and nothing on other nodes', () => {
    const { graph } = buildGraph(world(true));
    expect(graph.nodes.find((n) => n.id === 'secret:aws_secretsmanager_secret.decoy')?.decoy).toBe(true);
    expect(graph.nodes.filter((n) => 'decoy' in n).map((n) => n.id)).toEqual(['secret:aws_secretsmanager_secret.decoy']);
  });

  it('rejects an outgoing edge of a decoy in strict mode (INVALID_RESOURCE) and skips it with a warning otherwise', () => {
    const bad = [
      res('aws_secretsmanager_secret.decoy', 'secret', { decoy: true, relationships: [{ to: 'aws_secretsmanager_secret.real', kind: 'credential', evidence: evidence('x') }] }),
      res('aws_secretsmanager_secret.real', 'secret'),
    ];
    expect(() => buildGraph(bad)).toThrow(GraphBuildError);
    const lenient = buildGraph(bad, { strict: false });
    expect(lenient.graph.edges).toEqual([]);
    expect(lenient.warnings.map((w) => w.code)).toEqual(['DECOY_EDGE']);
  });

  it('ignores a crown jewel pin on a decoy with a warning', () => {
    const built = buildGraph(world(true), { crownJewelPins: ['aws_secretsmanager_secret.decoy', 'aws_secretsmanager_secret.real'] });
    expect(built.crownJewelPins).toEqual(['secret:aws_secretsmanager_secret.real']);
    expect(built.warnings.map((w) => w.code)).toEqual(['DECOY_PIN']);
  });
});

describe('analyses skip decoys', () => {
  it('lists no decoy as a crown jewel (even pinned) or an entry point', () => {
    const resources = world(true);
    resources.push(res('aws_lb.web2', 'entry', { fromInternet: [{ kind: 'network', evidence: evidence('x') }] }));
    const { graph } = buildGraph([...resources, res('aws_secretsmanager_secret.decoy2', 'secret', { decoy: true, fromInternet: [{ kind: 'read', evidence: evidence('x') }] })]);
    expect(listCrownJewels(graph, ['secret:aws_secretsmanager_secret.decoy'])).toEqual(['secret:aws_secretsmanager_secret.real']);
    expect(listEntryPoints(graph)).toEqual(['entry:aws_lb.web', 'entry:aws_lb.web2']);
  });

  it('keeps decoys out of hop distances and the blast radius counts, and reports decoyCount', () => {
    const { graph } = buildGraph(world(true));
    const without = buildGraph(world(false)).graph;
    expect([...hopDistances(graph).keys()]).toEqual([...hopDistances(without).keys()]);
    const radius = blastRadius(graph, 'internet');
    const base = blastRadius(without, 'internet');
    expect(radius.decoyCount).toBe(1);
    expect(radius.decoys).toEqual(['secret:aws_secretsmanager_secret.decoy']);
    const old: Record<string, unknown> = { ...radius };
    delete old['decoyCount'];
    delete old['decoys'];
    expect(old).toEqual(base);
    expect(base).not.toHaveProperty('decoyCount');
  });

  it('does not let a decoy beyond maxHops change `truncated`', () => {
    const { graph } = buildGraph(world(true));
    const without = buildGraph(world(false)).graph;
    expect(blastRadius(graph, 'internet', { maxHops: 3 }).truncated).toBe(blastRadius(without, 'internet', { maxHops: 3 }).truncated);
  });
});

describe('a scan with a decoy equals a scan without it on every old field', () => {
  it('has the same entry points, crown jewels, attack paths, choke points and fix set', () => {
    const withDecoy = scan(scanInput(world(true)));
    const without = scan(scanInput(world(false)));
    for (const field of ['entryPoints', 'crownJewels', 'attackPaths', 'chokePoints', 'minimalFixSet'] as const) {
      expect(withDecoy[field], field).toEqual(without[field]);
    }
    expect(withDecoy.attackPaths.length).toBeGreaterThan(0);
    expect(withDecoy.graph.nodes.some((n) => n.decoy === true)).toBe(true);
  });
});
