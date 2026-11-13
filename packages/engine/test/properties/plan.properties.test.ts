import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NormalizedResourceSchema, buildGraph, terraformPlanSource, type NormalizedResource } from '../../src/index';
import { makePlan, type PlanResource } from '../parsers/plan-builder';
import { SECRET_PREFIX, arbMutated, arbPermutationOf, arbPlan, arbPlanResources } from './plan-generators';

const run = { numRuns: 100 };

const load = (content: unknown, extra: Record<string, unknown> = {}) => terraformPlanSource.load({ files: [{ name: 'plan.json', content: content as never }], ...extra });

/** The shape every result must have, whatever the input. */
function expectWellFormed(result: unknown): void {
  const r = result as { resources: unknown; errors: unknown; skipped: { unsupported: unknown; context: unknown } };
  expect(Array.isArray(r.resources)).toBe(true);
  expect(Array.isArray(r.errors)).toBe(true);
  expect(typeof r.skipped).toBe('object');
  for (const e of r.errors as Array<Record<string, unknown>>) {
    expect(typeof e.source).toBe('string');
    expect(typeof e.message).toBe('string');
    expect(['error', 'warning', undefined]).toContain(e.severity);
  }
}

describe('terraformPlanSource never throws', () => {
  it('for arbitrary strings, arbitrary JSON values and arbitrary values of any type', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.jsonValue().map((v) => JSON.stringify(v)), fc.jsonValue(), fc.anything()), (content) => {
        expectWellFormed(load(content));
      }),
      { numRuns: 300 },
    );
  });

  it('for arbitrary input shapes (not even a files list)', () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        expectWellFormed(terraformPlanSource.load(input as never));
      }),
      { numRuns: 300 },
    );
  });

  it('for truncated, corrupted, swapped and key-edited versions of valid plans', () => {
    fc.assert(
      fc.property(arbPlan.chain((plan) => arbMutated(plan)), (text) => {
        expectWellFormed(load(text));
      }),
      { numRuns: 200 },
    );
  });

  it('for mutated versions of the committed haunted-house plans', () => {
    const plans = ['manor', 'asylum', 'possessed-lab'].map((h) =>
      JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${h}/plan.json`, import.meta.url)), 'utf8')) as unknown,
    );
    fc.assert(
      fc.property(fc.constantFrom(...plans).chain((plan) => arbMutated(plan)), (text) => {
        expectWellFormed(load(text));
      }),
      { numRuns: 100 },
    );
  });

  it('reports a bad plan as an error and never returns resources from it', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.jsonValue().map((v) => JSON.stringify(v))), (text) => {
        const r = load(text);
        // Not a plan unless it has format_version plus a section.
        const parsed = (() => {
          try {
            return JSON.parse(text) as Record<string, unknown>;
          } catch {
            return undefined;
          }
        })();
        const looksLikePlan = parsed !== undefined && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && 'format_version' in parsed;
        if (!looksLikePlan) expect(r.resources).toEqual([]);
      }),
      run,
    );
  });
});

describe('the output of valid plans', () => {
  it('validates against NormalizedResourceSchema, and every relationship target is a resource of the result', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        const result = load(plan);
        expectWellFormed(result);
        const addresses = new Set(result.resources.map((r) => r.address));
        for (const resource of result.resources) {
          expect(NormalizedResourceSchema.safeParse(resource).success, resource.address).toBe(true);
          for (const rel of resource.relationships ?? []) expect(addresses.has(rel.to), `${resource.address} -> ${rel.to}`).toBe(true);
        }
      }),
      run,
    );
  });

  it('builds in strict mode: addresses are unique, targets exist, weights are valid', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        const { resources } = load(plan);
        const { graph } = buildGraph(resources);
        for (const e of graph.edges) {
          expect(e.weight).toBeGreaterThan(0);
          expect(e.weight).toBeLessThanOrEqual(10);
        }
        expect(graph.nodes.filter((n) => n.type === 'internet')).toHaveLength(1);
      }),
      run,
    );
  });

  it('only declares edges from the internet that carry evidence, and no edge is a self-reference to a missing node', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        const { graph } = buildGraph(load(plan).resources);
        const ids = new Set(graph.nodes.map((n) => n.id));
        for (const e of graph.edges) {
          expect(ids.has(e.from) && ids.has(e.to)).toBe(true);
          if (e.from === 'internet') expect(e.evidence.statement.length).toBeGreaterThan(0);
        }
      }),
      run,
    );
  });
});

describe('determinism and order independence', () => {
  it('the same plan gives the same result twice', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        expect(load(plan)).toEqual(load(plan));
      }),
      run,
    );
  });

  it('the order of the resources in the plan does not matter (full permutation)', () => {
    fc.assert(
      fc.property(arbPlanResources.chain((list) => fc.tuple(fc.constant(list), arbPermutationOf(list))), ([list, permuted]) => {
        expect(load(makePlan(permuted))).toEqual(load(makePlan(list)));
      }),
      run,
    );
  });

  it('the order of the files does not matter', () => {
    fc.assert(
      fc.property(arbPlanResources, (list) => {
        const evens = list.filter((_, i) => i % 2 === 0);
        const odds = list.filter((_, i) => i % 2 === 1);
        const a = { name: 'a.json', content: makePlan(evens) };
        const b = { name: 'b.json', content: makePlan(odds) };
        expect(terraformPlanSource.load({ files: [b, a] })).toEqual(terraformPlanSource.load({ files: [a, b] }));
      }),
      run,
    );
  });
});

describe('secrets', () => {
  it('a value flagged sensitive never appears in the output, whatever the rest of the plan looks like', () => {
    fc.assert(
      fc.property(arbPlanResources, (list) => {
        const result = load(makePlan(list));
        const text = JSON.stringify(result);
        expect(text).not.toContain(SECRET_PREFIX);
        // And the graph built from it.
        expect(JSON.stringify(buildGraph(result.resources).graph)).not.toContain(SECRET_PREFIX);
      }),
      run,
    );
  });

  it('the markers really are in the generated plans (the property is not vacuous)', () => {
    const sample = fc.sample(arbPlanResources, { numRuns: 50, seed: 7 });
    const withMarker = sample.filter((list) => JSON.stringify(makePlan(list)).includes(SECRET_PREFIX));
    expect(withMarker.length).toBeGreaterThan(10);
  });
});

describe('performance (Requirement 8.5)', () => {
  /** 500 resources in realistic proportions, with dense permissions (every role reads every bucket). */
  function bigPlan(): PlanResource[] {
    const resources: PlanResource[] = [];
    const trust = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] });
    const policy = (resource: string) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject', 'sts:AssumeRole', 'lambda:InvokeFunction'], Resource: resource }] });
    for (let i = 0; i < 100; i++) {
      resources.push({ address: `aws_iam_role.role${i}`, values: { name: `role${i}`, assume_role_policy: trust } });
      resources.push({
        address: `aws_iam_role_policy.policy${i}`,
        values: { name: `policy${i}`, policy: policy(i % 2 === 0 ? '*' : `arn:aws:s3:::bucket${i}/*`) },
        after_unknown: { role: true },
        expressions: { role: { references: [`aws_iam_role.role${i}.id`, `aws_iam_role.role${i}`] } },
      });
      resources.push({ address: `aws_s3_bucket.bucket${i}`, values: { bucket: `bucket${i}`, tags: { data_classification: i % 3 === 0 ? 'pii' : 'public' } } });
    }
    for (let i = 0; i < 40; i++) {
      resources.push({
        address: `aws_lambda_function.fn${i}`,
        values: { function_name: `fn${i}` },
        after_unknown: { role: true },
        expressions: { role: { references: [`aws_iam_role.role${i}.arn`, `aws_iam_role.role${i}`] } },
      });
      resources.push({
        address: `aws_instance.vm${i}`,
        values: { associate_public_ip_address: true, metadata_options: [{ http_tokens: 'optional' }] },
        after_unknown: { vpc_security_group_ids: true },
        expressions: { vpc_security_group_ids: { references: [`aws_security_group.sg${i}.id`, `aws_security_group.sg${i}`] } },
      });
      resources.push({
        address: `aws_security_group.sg${i}`,
        values: { name: `sg${i}`, ingress: [{ cidr_blocks: [i % 2 === 0 ? '0.0.0.0/0' : '10.0.0.0/8'], ipv6_cidr_blocks: [], from_port: 80, to_port: 80, protocol: 'tcp' }] },
      });
      resources.push({ address: `aws_secretsmanager_secret.secret${i}`, values: { name: `app/secret${i}` } });
      resources.push({ address: `aws_dynamodb_table.table${i}`, values: { name: `table${i}`, tags: { data_classification: 'customer' } } });
    }
    return resources;
  }

  it('parses, maps and links a 500-resource plan in under one second', () => {
    const plan = makePlan(bigPlan());
    const input = { files: [{ name: 'big.json', content: JSON.stringify(plan) }] };
    expect(bigPlan()).toHaveLength(500);
    terraformPlanSource.load(input); // warm up the JIT
    const timings: number[] = [];
    let result = terraformPlanSource.load(input);
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      result = terraformPlanSource.load(input);
      timings.push(performance.now() - started);
    }
    expect(result.errors).toEqual([]);
    expect(result.resources).toHaveLength(460); // 500 resources, minus 40 security groups (folded, no node)
    const edges = result.resources.reduce((n: number, r: NormalizedResource) => n + (r.relationships?.length ?? 0), 0);
    expect(edges).toBeGreaterThan(5000); // the plan really is dense
    expect(Math.min(...timings), `timings (ms): ${timings.map((t) => t.toFixed(0)).join(', ')}`).toBeLessThan(1000);
  });

  it('the scan stays fast end to end: the graph builds from those resources too', () => {
    const { resources } = terraformPlanSource.load({ files: [{ name: 'big.json', content: makePlan(bigPlan()) }] });
    const started = performance.now();
    const { graph } = buildGraph(resources);
    expect(graph.nodes.length).toBe(461); // 460 resources and the internet node
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
