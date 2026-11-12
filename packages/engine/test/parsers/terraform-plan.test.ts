import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPlanResources, type PlanInput } from '../../src/parsers/terraform-plan';
import { isRedacted, isUnknown, refsAt, refsUnder, valueAt, type RawResource } from '../../src/parsers/types';

// ---------------------------------------------------------------------------
// Helpers for hand-made plans
// ---------------------------------------------------------------------------

interface PlanResource {
  address: string;
  type?: string;
  values?: Record<string, unknown>;
  sensitive_values?: unknown;
  after_unknown?: unknown;
  after_sensitive?: unknown;
  actions?: string[];
  expressions?: Record<string, unknown>;
}

function makePlan(resources: PlanResource[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  const typeOf = (r: PlanResource): string => r.type ?? r.address.replace(/\[.*$/, '').split('.').slice(-2)[0]!;
  return {
    format_version: '1.2',
    planned_values: {
      root_module: {
        resources: resources.map((r) => ({
          address: r.address,
          mode: 'managed',
          type: typeOf(r),
          name: r.address.split('.').pop(),
          values: r.values ?? {},
          sensitive_values: r.sensitive_values ?? {},
        })),
      },
    },
    resource_changes: resources.map((r) => ({
      address: r.address,
      mode: 'managed',
      type: typeOf(r),
      change: { actions: r.actions ?? ['create'], after_unknown: r.after_unknown ?? {}, after_sensitive: r.after_sensitive ?? {} },
    })),
    configuration: {
      provider_config: { aws: { name: 'aws', expressions: { region: { constant_value: 'eu-west-1' }, access_key: { constant_value: 'AKIAEXAMPLEHAUNTED01' } } } },
      root_module: {
        resources: resources.map((r) => ({
          address: r.address.replace(/\[.*?\]/g, ''),
          mode: 'managed',
          type: typeOf(r),
          provider_config_key: 'aws',
          expressions: r.expressions ?? {},
        })),
      },
    },
    ...extra,
  };
}

const load = (plan: unknown, options = {}) => loadPlanResources({ files: [{ name: 'plan.json', content: plan as object }] }, options);
const one = (plan: unknown, address: string): RawResource => {
  const r = load(plan).resources.find((x) => x.address === address);
  if (!r) throw new Error(`no resource ${address}`);
  return r;
};
const errorsOf = <T extends { severity?: string }>(r: { errors: T[] }): T[] => r.errors.filter((e) => (e.severity ?? 'error') === 'error');

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

describe('loadPlanResources: basics', () => {
  it('reads address, type, attributes and source (line 0)', () => {
    const r = load(makePlan([{ address: 'aws_s3_bucket.logs', values: { bucket: 'b', tags: { env: 'prod' }, versioning: [{ enabled: true }] } }]));
    expect(r.errors).toEqual([]);
    expect(r.resources).toHaveLength(1);
    const res = r.resources[0]!;
    expect(res).toMatchObject({ address: 'aws_s3_bucket.logs', awsType: 'aws_s3_bucket', source: { file: 'plan.json', line: 0 } });
    expect(valueAt(res, 'bucket')).toBe('b');
    expect(valueAt(res, 'tags.env')).toBe('prod');
    expect(valueAt(res, 'versioning.0.enabled')).toBe(true);
  });

  it('accepts a JSON string as well as an object, and sorts resources by address', () => {
    const plan = makePlan([{ address: 'aws_s3_bucket.b' }, { address: 'aws_s3_bucket.a' }]);
    const fromText = loadPlanResources({ files: [{ name: 'p.json', content: JSON.stringify(plan) }] });
    expect(fromText.resources.map((x) => x.address)).toEqual(['aws_s3_bucket.a', 'aws_s3_bucket.b']);
    expect(fromText.errors).toEqual([]);
  });

  it('records the provider region from the constant, and never reads credentials', () => {
    const r = load(makePlan([{ address: 'aws_s3_bucket.a' }]));
    expect(r.resources[0]!.providerRegion).toBe('eu-west-1');
    expect(JSON.stringify(r)).not.toContain('AKIA');
  });

  it('skips delete-only resources', () => {
    const r = load(makePlan([{ address: 'aws_s3_bucket.gone', actions: ['delete'] }, { address: 'aws_s3_bucket.kept', actions: ['update'] }, { address: 'aws_s3_bucket.new', actions: ['delete', 'create'] }]));
    expect(r.resources.map((x) => x.address)).toEqual(['aws_s3_bucket.kept', 'aws_s3_bucket.new']);
  });

  it('ignores data sources with one warning per type', () => {
    const plan = makePlan([{ address: 'aws_s3_bucket.a' }]);
    (plan.resource_changes as unknown[]).push(
      { address: 'data.aws_caller_identity.me', mode: 'data', type: 'aws_caller_identity', change: { actions: ['read'] } },
      { address: 'data.aws_caller_identity.you', mode: 'data', type: 'aws_caller_identity', change: { actions: ['read'] } },
      { address: 'data.aws_region.cur', mode: 'data', type: 'aws_region', change: { actions: ['read'] } },
    );
    const r = load(plan);
    expect(r.resources).toHaveLength(1);
    const warnings = r.errors.filter((e) => e.severity === 'warning');
    expect(warnings.map((w) => w.message)).toEqual([
      expect.stringContaining('"aws_caller_identity"'),
      expect.stringContaining('"aws_region"'),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Unknown values and references
// ---------------------------------------------------------------------------

describe('unknown values and references', () => {
  const plan = makePlan([
    { address: 'aws_iam_role.fn' },
    {
      address: 'aws_lambda_function.api',
      values: { function_name: 'api' },
      after_unknown: { role: true, arn: true, vpc_config: [{ subnet_ids: true }], tags_all: {}, other: false },
      expressions: {
        function_name: { constant_value: 'api' },
        role: { references: ['aws_iam_role.fn.arn', 'aws_iam_role.fn'] },
        vpc_config: [{ subnet_ids: { references: ['aws_subnet.a.id', 'aws_subnet.a', 'var.extra'] } }],
      },
    },
    { address: 'aws_subnet.a' },
  ]);

  it('turns after_unknown leaves into Unknown sentinels, keeping known values', () => {
    const lambda = one(plan, 'aws_lambda_function.api');
    expect(valueAt(lambda, 'function_name')).toBe('api');
    const role = valueAt(lambda, 'role');
    expect(isUnknown(role)).toBe(true);
    expect(role).toEqual({ unknown: true, ref: 'aws_iam_role.fn.arn', refs: ['aws_iam_role.fn'] });
    expect(isUnknown(valueAt(lambda, 'arn'))).toBe(true);
    expect(valueAt(lambda, 'arn')).toEqual({ unknown: true, ref: 'arn', refs: [] });
    expect(valueAt(lambda, 'other')).toBeUndefined();
    expect(valueAt(lambda, 'tags_all')).toBeUndefined();
  });

  it('creates missing containers for unknown values inside nested blocks, aligned by index', () => {
    const lambda = one(plan, 'aws_lambda_function.api');
    const ids = valueAt(lambda, 'vpc_config.0.subnet_ids');
    expect(isUnknown(ids)).toBe(true);
    expect(ids).toMatchObject({ refs: ['aws_subnet.a'] });
  });

  it('resolves references in both forms (attribute and resource) to addresses, and drops non-resource ones', () => {
    const lambda = one(plan, 'aws_lambda_function.api');
    expect(refsAt(lambda, 'role')).toEqual(['aws_iam_role.fn']);
    expect(refsAt(lambda, 'vpc_config.0.subnet_ids')).toEqual(['aws_subnet.a']);
    expect(refsAt(lambda, 'function_name')).toEqual([]);
  });

  it('gives an unknown nested value the references of its nearest ancestor expression', () => {
    const p = makePlan([
      { address: 'aws_security_group.lb' },
      {
        address: 'aws_security_group.app',
        values: { ingress: [{ from_port: 80 }] },
        after_unknown: { ingress: [{ security_groups: true }] },
        expressions: { ingress: { references: ['aws_security_group.lb.id', 'aws_security_group.lb'] } },
      },
    ]);
    const app = one(p, 'aws_security_group.app');
    expect(valueAt(app, 'ingress.0.from_port')).toBe(80);
    expect(valueAt(app, 'ingress.0.security_groups')).toMatchObject({ unknown: true, refs: ['aws_security_group.lb'] });
    expect(refsUnder(app, 'ingress')).toEqual(['aws_security_group.lb']);
  });

  it('keeps references of known values (iam_instance_profile is known but also a reference)', () => {
    const p = makePlan([
      { address: 'aws_iam_instance_profile.web' },
      { address: 'aws_instance.web', values: { iam_instance_profile: 'web-profile' }, expressions: { iam_instance_profile: { references: ['aws_iam_instance_profile.web.name', 'aws_iam_instance_profile.web'] } } },
    ]);
    const web = one(p, 'aws_instance.web');
    expect(valueAt(web, 'iam_instance_profile')).toBe('web-profile');
    expect(refsAt(web, 'iam_instance_profile')).toEqual(['aws_iam_instance_profile.web']);
  });

  it('ignores references to variables, locals, data sources, module outputs and unknown addresses', () => {
    const p = makePlan([
      { address: 'aws_lambda_function.f', expressions: { a: { references: ['var.x', 'local.y', 'data.aws_x.y.id', 'module.m.out', 'each.key', 'aws_missing.nope.arn'] } } },
    ]);
    expect(one(p, 'aws_lambda_function.f').refs).toEqual({});
  });

  it('resolves count/for_each instances: an unindexed reference points at all instances, an indexed one at that instance', () => {
    const p = makePlan([
      { address: 'aws_subnet.s[0]' },
      { address: 'aws_subnet.s[1]' },
      { address: 'aws_subnet.k["a"]' },
      { address: 'aws_instance.i', expressions: { all: { references: ['aws_subnet.s'] }, one: { references: ['aws_subnet.s[1].id', 'aws_subnet.s[1]'] }, keyed: { references: ['aws_subnet.k["a"].id'] } } },
    ]);
    const i = one(p, 'aws_instance.i');
    expect(refsAt(i, 'all')).toEqual(['aws_subnet.s[0]', 'aws_subnet.s[1]']);
    expect(refsAt(i, 'one')).toEqual(['aws_subnet.s[1]']);
    expect(refsAt(i, 'keyed')).toEqual(['aws_subnet.k["a"]']);
  });

  it('finds configuration for an instance address with an index', () => {
    const p = makePlan([
      { address: 'aws_iam_role.r' },
      { address: 'aws_lambda_function.f[0]', after_unknown: { role: true }, expressions: { role: { references: ['aws_iam_role.r.arn'] } } },
    ]);
    expect(valueAt(one(p, 'aws_lambda_function.f[0]'), 'role')).toMatchObject({ unknown: true, refs: ['aws_iam_role.r'] });
  });

  it('resolves references inside child modules relative to the module', () => {
    const plan = {
      format_version: '1.2',
      planned_values: {
        root_module: {
          resources: [{ address: 'aws_iam_role.top', mode: 'managed', type: 'aws_iam_role', values: {} }],
          child_modules: [
            {
              address: 'module.net',
              resources: [
                { address: 'module.net.aws_iam_role.r', mode: 'managed', type: 'aws_iam_role', values: {} },
                { address: 'module.net.aws_lambda_function.f', mode: 'managed', type: 'aws_lambda_function', values: {} },
              ],
            },
          ],
        },
      },
      resource_changes: [
        { address: 'module.net.aws_lambda_function.f', mode: 'managed', type: 'aws_lambda_function', change: { actions: ['create'], after_unknown: { role: true } } },
      ],
      configuration: {
        root_module: {
          resources: [{ address: 'aws_iam_role.top', mode: 'managed', type: 'aws_iam_role', expressions: {} }],
          module_calls: {
            net: {
              module: {
                resources: [
                  { address: 'aws_iam_role.r', mode: 'managed', type: 'aws_iam_role', expressions: {} },
                  { address: 'aws_lambda_function.f', mode: 'managed', type: 'aws_lambda_function', expressions: { role: { references: ['aws_iam_role.r.arn', 'aws_iam_role.r'] } } },
                ],
              },
            },
          },
        },
      },
    };
    const res = load(plan);
    expect(errorsOf(res)).toEqual([]);
    expect(res.resources.map((r) => r.address)).toEqual(['aws_iam_role.top', 'module.net.aws_iam_role.r', 'module.net.aws_lambda_function.f']);
    expect(refsAt(res.resources[2]!, 'role')).toEqual(['module.net.aws_iam_role.r']);
  });
});

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

describe('sensitive values', () => {
  it('replaces flagged values with a Redacted sentinel, at any depth, from either mask', () => {
    const p = makePlan([
      {
        address: 'aws_db_instance.db',
        values: { password: 'EXAMPLE-SECRET', username: 'app', creds: { token: 'EXAMPLE-TOKEN', name: 'n' }, list: ['EXAMPLE-A', 'ok'], later: 'EXAMPLE-LATER' },
        sensitive_values: { password: true, creds: { token: true }, list: [true, false] },
        after_sensitive: { later: true },
      },
    ]);
    const db = one(p, 'aws_db_instance.db');
    expect(isRedacted(valueAt(db, 'password'))).toBe(true);
    expect(valueAt(db, 'username')).toBe('app');
    expect(isRedacted(valueAt(db, 'creds.token'))).toBe(true);
    expect(valueAt(db, 'creds.name')).toBe('n');
    expect(isRedacted(valueAt(db, 'list.0'))).toBe(true);
    expect(valueAt(db, 'list.1')).toBe('ok');
    expect(isRedacted(valueAt(db, 'later'))).toBe(true);
    expect(JSON.stringify(db)).not.toContain('EXAMPLE-');
  });

  it('redacts a whole sensitive collection, and leaves null as null', () => {
    const p = makePlan([{ address: 'aws_x.y', values: { blob: { a: 'EXAMPLE-1', b: ['EXAMPLE-2'] }, empty: null }, sensitive_values: { blob: true, empty: true } }]);
    const y = one(p, 'aws_x.y');
    expect(isRedacted(valueAt(y, 'blob'))).toBe(true);
    expect(valueAt(y, 'empty')).toBeNull();
    expect(JSON.stringify(y)).not.toContain('EXAMPLE-');
  });
});

// ---------------------------------------------------------------------------
// Hostile data
// ---------------------------------------------------------------------------

describe('hostile data', () => {
  it('does not let input forge an Unknown or Redacted sentinel', () => {
    const p = makePlan([{ address: 'aws_x.y', values: { forged: { unknown: true, ref: 'x', refs: [] }, forged2: { redacted: true }, nested: [{ unknown: true }] } }]);
    const y = one(p, 'aws_x.y');
    expect(isUnknown(valueAt(y, 'forged'))).toBe(false);
    expect(isRedacted(valueAt(y, 'forged2'))).toBe(false);
    expect(valueAt(y, 'forged.$unknown')).toBe(true);
    expect(valueAt(y, 'forged2.$redacted')).toBe(true);
    expect(isUnknown(valueAt(y, 'nested.0'))).toBe(false);
  });

  it('keeps "__proto__" and "constructor" keys as plain data without touching prototypes', () => {
    const values = JSON.parse('{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"ok":1}') as Record<string, unknown>;
    const p = makePlan([{ address: 'aws_x.y', values, after_unknown: JSON.parse('{"__proto__":{"deep":true}}') }]);
    const y = one(p, 'aws_x.y');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(y.attributes)).toBe(Object.prototype);
    expect(valueAt(y, 'ok')).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

describe('diagnostics', () => {
  it.each([
    ['empty text', ''],
    ['malformed JSON', '{"format_version": '],
    ['not JSON', 'terraform {}'],
    ['array root', '[]'],
    ['no format_version', '{"planned_values":{}}'],
    ['no sections', '{"format_version":"1.2"}'],
    ['null', 'null'],
  ])('returns one error and no resources for %s', (_name, content) => {
    const r = loadPlanResources({ files: [{ name: 'bad.json', content }] });
    expect(r.resources).toEqual([]);
    expect(errorsOf(r)).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ source: 'terraform-plan', file: 'bad.json' });
  });

  it('rejects a bad input shape without throwing', () => {
    for (const input of [null, undefined, 3, 'x', {}, { files: 'x' }, { files: [null] }, { files: [{ name: 'a' }] }]) {
      const r = loadPlanResources(input as unknown as PlanInput);
      expect(r.resources).toEqual([]);
      expect(errorsOf(r).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('warns about a newer format_version and still parses', () => {
    const p = makePlan([{ address: 'aws_s3_bucket.a' }], { format_version: '2.0' });
    const r = load(p);
    expect(r.resources).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ severity: 'warning' });
    expect(r.errors[0]!.message).toMatch(/2\.0/);
  });

  it('warns when the plan reports errored: true', () => {
    const r = load(makePlan([{ address: 'aws_s3_bucket.a' }], { errored: true }));
    expect(r.resources).toHaveLength(1);
    expect(r.errors.filter((e) => e.severity === 'warning')).toHaveLength(1);
  });

  it('keeps the resources of the files that parsed when another file fails', () => {
    const r = loadPlanResources({
      files: [
        { name: 'good.json', content: makePlan([{ address: 'aws_s3_bucket.a' }]) },
        { name: 'bad.json', content: '{' },
        { name: 'good2.json', content: makePlan([{ address: 'aws_s3_bucket.b' }]) },
      ],
    });
    expect(r.resources.map((x) => x.address)).toEqual(['aws_s3_bucket.a', 'aws_s3_bucket.b']);
    expect(r.resources.map((x) => x.source.file)).toEqual(['good.json', 'good2.json']);
    expect(errorsOf(r).map((e) => e.file)).toEqual(['bad.json']);
  });

  it('rejects input nested deeper than the limit', () => {
    const deep = '['.repeat(500) + ']'.repeat(500);
    const r = loadPlanResources({ files: [{ name: 'deep.json', content: deep }] });
    expect(errorsOf(r)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Options and determinism
// ---------------------------------------------------------------------------

describe('options and determinism', () => {
  it('prefixes addresses and references with sourceLabel', () => {
    const p = makePlan([{ address: 'aws_iam_role.r' }, { address: 'aws_lambda_function.f', after_unknown: { role: true }, expressions: { role: { references: ['aws_iam_role.r.arn'] } } }]);
    const r = load(p, { sourceLabel: 'prod' });
    expect(r.resources.map((x) => x.address)).toEqual(['prod/aws_iam_role.r', 'prod/aws_lambda_function.f']);
    expect(refsAt(r.resources[1]!, 'role')).toEqual(['prod/aws_iam_role.r']);
    expect(valueAt(r.resources[1]!, 'role')).toMatchObject({ refs: ['prod/aws_iam_role.r'] });
  });

  it('uses lineIndex for source when the address is found and the entry is valid', () => {
    const p = makePlan([{ address: 'aws_s3_bucket.a' }, { address: 'aws_s3_bucket.b' }, { address: 'aws_s3_bucket.c' }]);
    const r = load(p, { lineIndex: { 'aws_s3_bucket.a': { file: 'main.tf', line: 12 }, 'aws_s3_bucket.b': { file: 'main.tf', line: -1 } } });
    expect(r.resources.map((x) => x.source)).toEqual([
      { file: 'main.tf', line: 12 },
      { file: 'plan.json', line: 0 },
      { file: 'plan.json', line: 0 },
    ]);
  });

  it('gives the same result for any order of resources and of files', () => {
    const a = makePlan([{ address: 'aws_s3_bucket.a' }, { address: 'aws_s3_bucket.b' }, { address: 'aws_s3_bucket.c' }]);
    const b = makePlan([{ address: 'aws_s3_bucket.c' }, { address: 'aws_s3_bucket.a' }, { address: 'aws_s3_bucket.b' }]);
    expect(load(a).resources.map((r) => r.address)).toEqual(load(b).resources.map((r) => r.address));
  });
});

// ---------------------------------------------------------------------------
// Committed fixtures
// ---------------------------------------------------------------------------

const fixture = (house: string): string => readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url)), 'utf8');
const loadHouse = (house: string) => loadPlanResources({ files: [{ name: `${house}/plan.json`, content: fixture(house) }] });
const get = (resources: RawResource[], address: string): RawResource => {
  const r = resources.find((x) => x.address === address);
  if (!r) throw new Error(`missing ${address}`);
  return r;
};

describe('committed haunted-house plans', () => {
  const SECRETS = ['EXAMPLE-NOT-A-REAL-PASSWORD', 'EXAMPLE-PARTNER-KEY-NOT-REAL', 'AKIAEXAMPLEHAUNTED01'];

  it.each(['manor', 'asylum', 'possessed-lab'])('%s loads without errors or warnings, with one RawResource per planned resource', (house) => {
    const result = loadHouse(house);
    expect(result.errors).toEqual([]);
    const plan = JSON.parse(fixture(house)) as { planned_values: { root_module: { resources: unknown[] } } };
    expect(result.resources).toHaveLength(plan.planned_values.root_module.resources.length);
    expect(result.resources.every((r) => r.source.line === 0 && r.source.file === `${house}/plan.json`)).toBe(true);
    expect(result.resources.every((r) => r.providerRegion === 'us-east-1')).toBe(true);
  });

  it.each(['manor', 'asylum', 'possessed-lab'])('%s: no sensitive value or credential reaches the RawResources', (house) => {
    const text = JSON.stringify(loadHouse(house).resources);
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
  });

  it('manor: instance profile, security group and policy are linked and readable', () => {
    const { resources } = loadHouse('manor');
    const web = get(resources, 'aws_instance.web');
    expect(valueAt(web, 'metadata_options.0.http_tokens')).toBe('optional');
    expect(valueAt(web, 'associate_public_ip_address')).toBe(true);
    expect(refsAt(web, 'iam_instance_profile')).toEqual(['aws_iam_instance_profile.web']);
    expect(refsAt(web, 'vpc_security_group_ids')).toEqual(['aws_security_group.web']);
    const profile = get(resources, 'aws_iam_instance_profile.web');
    expect(refsAt(profile, 'role')).toEqual(['aws_iam_role.web']);
    const policy = get(resources, 'aws_iam_role_policy.web_s3');
    expect(typeof valueAt(policy, 'policy')).toBe('string');
    expect(refsAt(policy, 'role')).toEqual(['aws_iam_role.web']);
    expect(isUnknown(valueAt(policy, 'role'))).toBe(true);
    expect(valueAt(get(resources, 'aws_s3_bucket.customers'), 'tags.data_classification')).toBe('pii');
  });

  it('asylum: lambda role, function url and the database password link are resolved; secrets are redacted', () => {
    const { resources } = loadHouse('asylum');
    const fn = get(resources, 'aws_lambda_function.api');
    expect(refsAt(fn, 'role')).toEqual(['aws_iam_role.fn']);
    expect(isUnknown(valueAt(fn, 'role'))).toBe(true);
    const url = get(resources, 'aws_lambda_function_url.api');
    expect(valueAt(url, 'authorization_type')).toBe('NONE');
    expect(refsAt(url, 'function_name')).toEqual(['aws_lambda_function.api']);
    const db = get(resources, 'aws_db_instance.customers');
    expect(isRedacted(valueAt(db, 'password'))).toBe(true);
    expect(refsAt(db, 'password')).toEqual(['aws_secretsmanager_secret_version.db_password']);
    const version = get(resources, 'aws_secretsmanager_secret_version.db_password');
    expect(isRedacted(valueAt(version, 'secret_string'))).toBe(true);
    expect(refsAt(version, 'secret_id')).toEqual(['aws_secretsmanager_secret.db_password']);
    expect(valueAt(db, 'tags.data_classification')).toBe('pii');
  });

  it('possessed-lab: gateway integration, load balancer chain, task role and OIDC trust are linked', () => {
    const { resources } = loadHouse('possessed-lab');
    const integration = get(resources, 'aws_api_gateway_integration.chat');
    expect(isUnknown(valueAt(integration, 'uri'))).toBe(true);
    expect(refsAt(integration, 'uri')).toEqual(['aws_bedrockagent_agent.support']);
    expect(refsAt(integration, 'credentials')).toEqual(['aws_iam_role.chat_gateway']);
    const method = get(resources, 'aws_api_gateway_method.chat');
    expect(valueAt(method, 'authorization')).toBe('NONE');
    expect(refsAt(method, 'rest_api_id')).toEqual(['aws_api_gateway_rest_api.chat']);
    const agent = get(resources, 'aws_bedrockagent_agent.support');
    expect(refsAt(agent, 'agent_resource_role_arn')).toEqual(['aws_iam_role.agent_tools']);
    expect(refsAt(get(resources, 'aws_lb_listener.http'), 'default_action.0.target_group_arn')).toEqual(['aws_lb_target_group.legacy']);
    expect(refsAt(get(resources, 'aws_lb.web'), 'security_groups')).toEqual(['aws_security_group.lb']);
    const service = get(resources, 'aws_ecs_service.legacy');
    expect(refsAt(service, 'load_balancer.0.target_group_arn')).toEqual(['aws_lb_target_group.legacy']);
    expect(refsAt(service, 'task_definition')).toEqual(['aws_ecs_task_definition.legacy']);
    expect(refsUnder(service, 'network_configuration')).toEqual(['aws_security_group.app', 'aws_subnet.a', 'aws_subnet.b']);
    expect(refsAt(get(resources, 'aws_ecs_task_definition.legacy'), 'task_role_arn')).toEqual(['aws_iam_role.task']);
    expect(refsUnder(get(resources, 'aws_security_group.app'), 'ingress')).toEqual(['aws_security_group.lb']);
    expect(valueAt(get(resources, 'aws_security_group.lb'), 'ingress.0.cidr_blocks.0')).toBe('0.0.0.0/0');
    const trust = valueAt(get(resources, 'aws_iam_role.ci_deploy'), 'assume_role_policy');
    expect(typeof trust).toBe('string');
    expect(trust).toContain('token.actions.githubusercontent.com:sub');
  });
});
