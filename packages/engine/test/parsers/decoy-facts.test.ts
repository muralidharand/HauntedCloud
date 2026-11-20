import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPlanResources, mapAndLink, terraformPlanSource } from '../../src/index';
import { loggingFactsOf } from '../../src/parsers/aws/logging-facts';
import { hasOnlyGeneratedValues, secretValueOrigin } from '../../src/parsers/aws/decoy-facts';
import type { RawResource, RawValue } from '../../src/parsers/types';
import { makePlan } from './plan-builder';

const decoyPlan = readFileSync(fileURLToPath(new URL('../fixtures/decoys/secret-decoy-plan.json', import.meta.url)), 'utf8');
const load = (content: string) => loadPlanResources({ files: [{ name: 'plan.json', content }] });
const byAddress = (resources: RawResource[], address: string): RawResource => {
  const found = resources.find((r) => r.address === address);
  if (found === undefined) throw new Error(`missing ${address}`);
  return found;
};
const version = 'aws_secretsmanager_secret_version.decoy_secret_task';

describe('redaction sentinel ref', () => {
  it('keeps the data source address (no attribute, no value) when the sensitive attribute is a reference', () => {
    const { resources, errors } = load(decoyPlan);
    expect(byAddress(resources, version).attributes['secret_string']).toEqual({
      redacted: true,
      ref: 'data.aws_secretsmanager_random_password.decoy_secret_task',
    });
    expect(JSON.stringify(resources)).not.toContain('EXAMPLE-generated-at-plan-time');
    expect(errors).toEqual([]);
  });

  it('keeps the plain sentinel when the attribute has no reference or a constant', () => {
    const plan = makePlan(
      [
        { address: 'aws_secretsmanager_secret_version.a', values: { secret_string: 'EXAMPLE-x' }, sensitive_values: { secret_string: true } },
        {
          address: 'aws_secretsmanager_secret_version.b',
          values: { secret_string: 'EXAMPLE-y' },
          sensitive_values: { secret_string: true },
          expressions: { secret_string: { constant_value: 'EXAMPLE-y' } },
        },
      ],
    );
    const { resources } = load(JSON.stringify(plan));
    expect(byAddress(resources, 'aws_secretsmanager_secret_version.a').attributes['secret_string']).toEqual({ redacted: true });
    expect(byAddress(resources, 'aws_secretsmanager_secret_version.b').attributes['secret_string']).toEqual({ redacted: true });
  });

  it('keeps the reference address of a resource attribute as written', () => {
    const plan = makePlan([
      { address: 'aws_db_instance.db', values: { password: 'EXAMPLE-z' }, sensitive_values: { password: true }, expressions: { password: { references: ['var.db_password'] } } },
    ]);
    const { resources } = load(JSON.stringify(plan));
    expect(byAddress(resources, 'aws_db_instance.db').attributes['password']).toEqual({ redacted: true, ref: 'var.db_password' });
  });
});

describe('quiet data type', () => {
  it('ignores aws_secretsmanager_random_password with no warning, and still warns for another data type', () => {
    const quiet = load(decoyPlan);
    expect(quiet.errors.filter((e) => e.message.includes('data source'))).toEqual([]);
    expect(quiet.resources.some((r) => r.awsType === 'aws_secretsmanager_random_password')).toBe(false);

    const other = JSON.parse(decoyPlan) as { resource_changes: unknown[] };
    other.resource_changes.push({ address: 'data.aws_caller_identity.me', mode: 'data', type: 'aws_caller_identity', change: { actions: ['read'] } });
    const warned = load(JSON.stringify(other));
    expect(warned.errors.map((e) => e.message)).toEqual(['data source type "aws_caller_identity" is ignored (data sources are not read from plans)']);
  });

  it('adds no node for the data source', () => {
    const result = terraformPlanSource.load({ files: [{ name: 'plan.json', content: decoyPlan }] });
    expect(result.resources.map((r) => r.address).some((a) => a.startsWith('data.'))).toBe(false);
  });
});

describe('secret value origin', () => {
  it('is generated only for a redacted value that comes from the random password data source', () => {
    const { resources } = load(decoyPlan);
    expect(secretValueOrigin(byAddress(resources, version))).toBe('generated');
    expect(hasOnlyGeneratedValues('aws_secretsmanager_secret.decoy_secret_task', resources)).toBe(true);
  });

  it('is literal-or-other for a constant, a variable, an absent value and another data source', () => {
    const mk = (secretString: RawValue | undefined): RawResource => ({
      address: 'aws_secretsmanager_secret_version.v',
      awsType: 'aws_secretsmanager_secret_version',
      attributes: secretString === undefined ? {} : { secret_string: secretString },
      refs: { secret_id: ['aws_secretsmanager_secret.s'] },
      source: { file: 'plan.json', line: 0 },
    });
    for (const value of ['EXAMPLE-literal', { redacted: true }, { redacted: true, ref: 'var.password' }, { redacted: true, ref: 'data.aws_ssm_parameter.p' }, undefined] as Array<RawValue | undefined>) {
      expect(secretValueOrigin(mk(value))).toBe('literal-or-other');
    }
    expect(hasOnlyGeneratedValues('aws_secretsmanager_secret.s', [mk('EXAMPLE-literal')])).toBe(false);
    expect(hasOnlyGeneratedValues('aws_secretsmanager_secret.none', [mk(undefined)])).toBe(false);
  });
});

describe('alert route facts', () => {
  const all = load(decoyPlan).resources;
  const facts = (address: string) =>
    loggingFactsOf(byAddress(all, address), new Map(all.map((r) => [r.address, r]))) ;

  it('reads the rule with its pattern, state, bus, tags and folded target', () => {
    const logging = facts('aws_cloudwatch_event_rule.decoy_secret_task_alarm').facts?.logging;
    expect(logging).toMatchObject({
      kind: 'event-rule',
      state: 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS',
      bus: 'default',
      tags: { 'hauntedcloud:decoy': 'true' },
      targets: [{ topic: 'aws_sns_topic.decoy_secret_task_alerts' }],
    });
    expect((logging as { pattern: Record<string, unknown> }).pattern['source']).toEqual(['aws.secretsmanager']);
  });

  it('reads the topic with its folded subscriber count and the policy with its literal rule ARN', () => {
    expect(facts('aws_sns_topic.decoy_secret_task_alerts').facts?.logging).toEqual({
      kind: 'sns-topic',
      tags: { 'hauntedcloud:decoy': 'true' },
      subscribers: 1,
    });
    expect(facts('aws_sns_topic_policy.decoy_secret_task_alerts').facts?.logging).toEqual({
      kind: 'sns-topic-policy',
      topic: 'aws_sns_topic.decoy_secret_task_alerts',
      allowsEventsFrom: ['arn:aws:events:us-east-1:123456789012:rule/decoy-secret-task-alarm'],
    });
  });

  it('applies the provider defaults: state ENABLED, default bus, no pattern, no targets, no subscribers', () => {
    const rule: RawResource = { address: 'aws_cloudwatch_event_rule.r', awsType: 'aws_cloudwatch_event_rule', attributes: {}, refs: {}, source: { file: 'p', line: 0 } };
    const topic: RawResource = { address: 'aws_sns_topic.t', awsType: 'aws_sns_topic', attributes: {}, refs: {}, source: { file: 'p', line: 0 } };
    expect(loggingFactsOf(rule, new Map([[rule.address, rule]])).facts?.logging).toEqual({ kind: 'event-rule', state: 'ENABLED', pattern: {}, bus: 'default', tags: {}, targets: [] });
    expect(loggingFactsOf(topic, new Map([[topic.address, topic]])).facts?.logging).toEqual({ kind: 'sns-topic', tags: {}, subscribers: 0 });
  });

  it('records Unknown values as unknown and an unparseable pattern with one warning', () => {
    const unknown: RawValue = { unknown: true, ref: 'x', refs: [] };
    const mk = (attributes: Record<string, RawValue>): RawResource => ({ address: 'aws_cloudwatch_event_rule.r', awsType: 'aws_cloudwatch_event_rule', attributes, refs: {}, source: { file: 'p', line: 0 } });
    const unknownRule = mk({ state: unknown, event_pattern: unknown, event_bus_name: 'custom' });
    expect(loggingFactsOf(unknownRule, new Map([[unknownRule.address, unknownRule]])).facts?.logging).toMatchObject({ state: 'unknown', pattern: 'unknown', bus: 'other' });
    const broken = mk({ event_pattern: '{not json' });
    const result = loggingFactsOf(broken, new Map([[broken.address, broken]]));
    expect(result.facts?.logging).toMatchObject({ pattern: 'unknown' });
    expect(result.warnings).toHaveLength(1);
    const policy: RawResource = { address: 'aws_sns_topic_policy.p', awsType: 'aws_sns_topic_policy', attributes: { policy: unknown }, refs: {}, source: { file: 'p', line: 0 } };
    expect(loggingFactsOf(policy, new Map([[policy.address, policy]])).facts?.logging).toMatchObject({ kind: 'sns-topic-policy', allowsEventsFrom: 'unknown' });
  });

  it('reports a policy that cannot be parsed as unknown with one warning', () => {
    const policy: RawResource = { address: 'aws_sns_topic_policy.p', awsType: 'aws_sns_topic_policy', attributes: { policy: '{not json' }, refs: {}, source: { file: 'p', line: 0 } };
    const result = loggingFactsOf(policy, new Map([[policy.address, policy]]));
    expect(result.facts?.logging).toMatchObject({ allowsEventsFrom: 'unknown' });
    expect(result.warnings).toHaveLength(1);
  });
});

describe('alert routes in the pipeline', () => {
  it('become logging nodes of subtype alert-route with no edges, no findings and no warnings', () => {
    const { resources: raws } = load(decoyPlan);
    const result = mapAndLink(raws);
    const routes = result.resources.filter((r) => r.subtype === 'alert-route');
    expect(routes.map((r) => r.address)).toEqual([
      'aws_cloudwatch_event_rule.decoy_secret_task_alarm',
      'aws_sns_topic.decoy_secret_task_alerts',
      'aws_sns_topic_policy.decoy_secret_task_alerts',
    ]);
    for (const r of routes) {
      expect(r.type).toBe('logging');
      expect(r.relationships ?? []).toEqual([]);
      expect(r.fromInternet ?? []).toEqual([]);
      expect(r.findings ?? []).toEqual([]);
    }
    expect(result.resources.every((r) => (r.relationships ?? []).length === 0 && (r.fromInternet ?? []).length === 0)).toBe(true);
    expect(result.errors.map((e) => [e.severity, e.code])).toEqual([['info', 'decoy-recognised']]);
    expect(result.skipped.unsupported).toEqual({});
  });
});
