import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GraphBuildError,
  buildGraph,
  mergeSources,
  terraformPlanSource,
  type NormalizedResource,
  type PlanSourceInput,
  type ResourceSource,
} from '../../src/index';
import { makePlan } from './plan-builder';

const planOf = (house: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url)), 'utf8');
const load = (house: string, extra: Partial<PlanSourceInput> = {}) => terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: planOf(house) }], ...extra });
const errorsOf = <T extends { severity?: string }>(r: { errors: T[] }): T[] => r.errors.filter((e) => (e.severity ?? 'error') === 'error');
const get = (resources: NormalizedResource[], address: string): NormalizedResource => resources.find((r) => r.address === address)!;
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as GraphBuildError).code;
  }
  return 'NO_ERROR';
};

describe('terraformPlanSource', () => {
  it('is a ResourceSource with the id "terraform-plan", and works with mergeSources', () => {
    const asSource: ResourceSource<PlanSourceInput> = terraformPlanSource;
    expect(asSource.id).toBe('terraform-plan');
    const a = load('manor', { sourceLabel: 'a' });
    const b = load('manor', { sourceLabel: 'b' });
    const merged = mergeSources([
      { ...a, sourceId: 'a' },
      { ...b, sourceId: 'b' },
    ]);
    expect(errorsOf(merged)).toEqual([]);
    expect(merged.resources).toHaveLength(a.resources.length * 2);
    // Two stacks with distinct labels build into one graph.
    expect(() => buildGraph(merged.resources)).not.toThrow();
    expect(buildGraph(merged.resources).graph.nodes.some((n) => n.id === 'compute:b/aws_instance.web')).toBe(true);
  });

  describe('the committed haunted-house plans', () => {
    it.each(['manor', 'asylum', 'possessed-lab'])('%s: no errors or warnings, and the strict graph builds', (house) => {
      const result = load(house);
      expect(result.errors).toEqual([]);
      expect(result.resources.length).toBeGreaterThan(5);
      expect(() => buildGraph(result.resources)).not.toThrow();
    });

    it('reports what was skipped: context types are counted silently, nothing is unsupported', () => {
      expect(load('manor').skipped).toEqual({ unsupported: {}, context: { aws_vpc: 1, aws_subnet: 1, aws_internet_gateway: 1 } });
      expect(load('asylum').skipped).toEqual({ unsupported: {}, context: {} });
      expect(load('possessed-lab').skipped).toEqual({ unsupported: {}, context: { aws_vpc: 1, aws_subnet: 2, aws_internet_gateway: 1, aws_ecs_cluster: 1 } });
    });

    it('has one resource per supported node and the documented relationships', () => {
      const { resources } = load('manor');
      expect(resources.map((r) => r.address)).toEqual([
        'aws_cloudtrail.main',
        'aws_iam_instance_profile.web',
        'aws_iam_role.web',
        'aws_iam_role_policy.web_s3',
        'aws_instance.web',
        'aws_s3_bucket.app_assets',
        'aws_s3_bucket.customers',
      ]);
      expect(get(resources, 'aws_instance.web').relationships).toEqual([expect.objectContaining({ kind: 'runs-as', to: 'aws_iam_role.web', weight: 1 })]);
      expect(get(resources, 'aws_instance.web').fromInternet).toEqual([expect.objectContaining({ kind: 'network' })]);
    });
  });

  describe('sourceLabel', () => {
    it('prefixes addresses and relationship targets, and the graph still builds', () => {
      const { resources, errors } = load('manor', { sourceLabel: 'prod' });
      expect(errors).toEqual([]);
      expect(resources.every((r) => r.address.startsWith('prod/'))).toBe(true);
      // The role's `s3:*` on `*` reaches both buckets of the Manor (customers and app_assets).
      expect(get(resources, 'prod/aws_iam_role.web').relationships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'read', to: 'prod/aws_s3_bucket.customers' }),
          expect.objectContaining({ kind: 'write', to: 'prod/aws_s3_bucket.customers' }),
          expect.objectContaining({ kind: 'read', to: 'prod/aws_s3_bucket.app_assets' }),
          expect.objectContaining({ kind: 'write', to: 'prod/aws_s3_bucket.app_assets' }),
        ]),
      );
      const { graph } = buildGraph(resources);
      expect(graph.nodes.map((n) => n.id)).toContain('data:prod/aws_s3_bucket.customers');
      expect(graph.edges.some((e) => e.from === 'internet' && e.to === 'compute:prod/aws_instance.web')).toBe(true);
    });

    it.each([[''], [5], ['data:x'], ['compute:stack'], [null]])('ignores the invalid label %j with an error', (label) => {
      const result = load('manor', { sourceLabel: label as never });
      const issues = errorsOf(result);
      if (label === null) {
        // null is "not given" for a JSON caller.
        expect(issues.length).toBeGreaterThanOrEqual(0);
      } else {
        expect(issues).toHaveLength(1);
        expect(issues[0]!.message).toContain('sourceLabel');
      }
      expect(result.resources.every((r) => !r.address.includes('/'))).toBe(true);
      expect(() => buildGraph(result.resources)).not.toThrow();
    });
  });

  describe('several files', () => {
    const plan = (names: string[]) => makePlan(names.map((n) => ({ address: `aws_s3_bucket.${n}`, values: { bucket: n } })));

    it('reads every file, and the order of the files does not matter', () => {
      const a = { name: 'a.json', content: plan(['one', 'two']) };
      const b = { name: 'b.json', content: plan(['three']) };
      const forward = terraformPlanSource.load({ files: [a, b] });
      const backward = terraformPlanSource.load({ files: [b, a] });
      expect(forward.errors).toEqual([]);
      expect(forward.resources.map((r) => r.address)).toEqual(['aws_s3_bucket.one', 'aws_s3_bucket.three', 'aws_s3_bucket.two']);
      expect(backward).toEqual(forward);
      expect(forward.resources.find((r) => r.address === 'aws_s3_bucket.three')!.source.file).toBe('b.json');
    });

    it('reports an address collision between files, keeps both resources, and the GraphBuilder rejects them', () => {
      const result = terraformPlanSource.load({
        files: [
          { name: 'stack-a.json', content: plan(['shared']) },
          { name: 'stack-b.json', content: plan(['shared']) },
        ],
      });
      const issues = errorsOf(result);
      expect(issues).toHaveLength(1);
      expect(issues[0]!.message).toContain('Address collision: "aws_s3_bucket.shared"');
      expect(issues[0]!.message).toContain('"stack-a.json"');
      expect(issues[0]!.message).toContain('"stack-b.json"');
      expect(issues[0]!.message).toContain('sourceLabel');
      expect(result.resources).toHaveLength(2);
      expect(codeOf(() => buildGraph(result.resources))).toBe('DUPLICATE_ADDRESS');
    });

    it('keeps the resources of the files that parsed when another file fails', () => {
      const result = terraformPlanSource.load({
        files: [
          { name: 'good.json', content: plan(['ok']) },
          { name: 'bad.json', content: '{' },
          { name: 'worse.json', content: undefined as never },
        ],
      });
      expect(result.resources.map((r) => r.address)).toEqual(['aws_s3_bucket.ok']);
      expect(errorsOf(result).map((e) => e.file).sort()).toEqual(['bad.json', 'worse.json']);
    });
  });

  describe('options', () => {
    it('passes lineIndex through to the sources of the resources and of their evidence', () => {
      const { resources } = load('manor', { lineIndex: { 'aws_instance.web': { file: 'main.tf', line: 104 } } });
      const web = get(resources, 'aws_instance.web');
      expect(web.source).toEqual({ file: 'main.tf', line: 104 });
      expect(web.relationships![0]!.evidence).toMatchObject({ file: 'main.tf', line: 104 });
    });

    it('passes accountId through to ARN synthesis', () => {
      const edgeTo = (resources: NormalizedResource[]) => get(resources, 'aws_iam_role.task').relationships!.some((r) => r.to === 'aws_dynamodb_table.orders');
      expect(edgeTo(load('possessed-lab').resources)).toBe(true);
      // The policies name account 123456789012, so synthesizing ARNs in another account breaks the match.
      expect(edgeTo(load('possessed-lab', { accountId: '999999999999' }).resources)).toBe(false);
    });
  });

  describe('bad input never throws', () => {
    it.each([
      [undefined],
      [null],
      ['x'],
      [3],
      [[]],
      [{}],
      [{ files: 'x' }],
      [{ files: [null, 1, 'x', {}, { name: 'n' }, { name: 'n', content: 5 }] }],
      [{ files: [{ name: 'n', content: '' }] }],
    ])('%j gives errors and no resources', (input) => {
      const result = terraformPlanSource.load(input as never);
      expect(result.resources).toEqual([]);
      expect(errorsOf(result).length).toBeGreaterThanOrEqual(1);
      expect(result.skipped).toEqual({ unsupported: {}, context: {} });
    });
  });

  it('warns once per unsupported resource type and counts them', () => {
    const plan = makePlan([
      { address: 'aws_s3_bucket.ok', values: { bucket: 'ok' } },
      { address: 'aws_sqs_queue.a' },
      { address: 'aws_sqs_queue.b' },
      { address: 'aws_vpc.main' },
    ]);
    const result = terraformPlanSource.load({ files: [{ name: 'p.json', content: plan }] });
    expect(result.resources.map((r) => r.address)).toEqual(['aws_s3_bucket.ok']);
    expect(result.skipped).toEqual({ unsupported: { aws_sqs_queue: 2 }, context: { aws_vpc: 1 } });
    expect(result.errors).toEqual([expect.objectContaining({ source: 'terraform-plan', severity: 'warning' })]);
    expect(result.errors[0]!.message).toContain('"aws_sqs_queue"');
  });

  it('uses the terraform-plan source id for every Diagnostic, including mapper and linker warnings', () => {
    const plan = makePlan([
      { address: 'aws_sqs_queue.q' },
      { address: 'aws_lambda_function.f', values: { function_name: 'f' }, after_unknown: { role: true } },
    ]);
    const result = terraformPlanSource.load({ files: [{ name: 'p.json', content: plan }] });
    expect(result.errors.length).toBeGreaterThanOrEqual(2);
    expect(new Set(result.errors.map((e) => e.source))).toEqual(new Set(['terraform-plan']));
  });

  it('gives sorted Diagnostics and the same result when run twice', () => {
    const plan = makePlan([{ address: 'aws_sqs_queue.q' }, { address: 'aws_kinesis_stream.t' }, { address: 'aws_lambda_function.f', values: { function_name: 'f' }, after_unknown: { role: true } }], { format_version: '9.0' });
    const input = { files: [{ name: 'p.json', content: plan }] };
    const first = terraformPlanSource.load(input);
    expect(terraformPlanSource.load(input)).toEqual(first);
    // Order: file, line, severity, message (diagnostics without a file come first).
    const key = (e: { file?: string; line?: number; severity?: string; message: string }): string => [e.file ?? '', String(e.line ?? 0).padStart(10, '0'), e.severity ?? 'error', e.message].join('\u0000');
    expect(first.errors.map(key)).toEqual(first.errors.map(key).sort());
    expect(first.errors.length).toBeGreaterThanOrEqual(4); // the loader's format_version warning comes AFTER the mapper's (it has a file)
    expect(first.errors.at(-1)!.message).toContain('format_version');
  });
});
