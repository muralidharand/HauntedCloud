import { describe, expect, it } from 'vitest';
import { allowsOlderThanMin } from '../../src/decoys/provider';
import { DecoySuggestionSchema } from '../../src/decoys/suggestion-types';
import { proposeDecoys } from '../../src/decoys/propose';
import { FIX_GENERATORS, DECOY_GENERATOR_DESCRIPTORS, proposeFixes, type ParameterValues, type Proposal } from '../../src/remediation';
import type { RawResource } from '../../src/parsers/types';
import { LAB_STEP, labContext } from './helpers';

const suggest = (edit?: Parameters<typeof labContext>[0], values: ParameterValues = {}, withSource = true) => {
  const [s] = proposeDecoys(labContext(edit, withSource), LAB_STEP, values);
  if (s === undefined) throw new Error('no suggestion');
  return s;
};
const proposalOf = (edit?: Parameters<typeof labContext>[0], values: ParameterValues = {}, withSource = true): Proposal => suggest(edit, values, withSource).plan.proposals[0] as Proposal;
const addresses = (p: Proposal): string[] => p.ops.map((op) => (op.op === 'add-resource' ? op.resource.address : ''));
const raw = (address: string, attributes: RawResource['attributes'], refs: RawResource['refs'] = {}): RawResource => ({ address, awsType: address.split('.')[0] as string, attributes, refs, source: { file: 'x.tf', line: 0 } });

describe('decoy-secret generator (lab)', () => {
  it('proposes the exact resources, in order, as add-resource ops only', () => {
    const p = proposalOf();
    expect(p.status).toBe('ready');
    expect(p.generator).toBe('decoy-secret');
    expect(p.rule).toBe('decoy');
    expect(addresses(p)).toEqual([
      'aws_secretsmanager_secret.decoy_secret_task',
      'aws_secretsmanager_secret_version.decoy_secret_task',
      'aws_iam_role_policy.decoy_secret_task',
      'aws_sns_topic.decoy_secret_task_alerts',
      'aws_sns_topic_policy.decoy_secret_task_alerts',
      'aws_cloudwatch_event_rule.decoy_secret_task_alarm',
      'aws_cloudwatch_event_target.decoy_secret_task_alarm',
    ]);
    expect(p.ops.every((op) => op.op === 'add-resource')).toBe(true);
    expect(DecoySuggestionSchema.safeParse(suggest()).success).toBe(true);
  });

  it('tags every resource that supports tags, and the secret value is the generated sentinel, never a literal', () => {
    const resources = proposalOf().ops.flatMap((op) => (op.op === 'add-resource' ? [op.resource] : []));
    for (const r of resources.filter((x) => ['aws_secretsmanager_secret', 'aws_sns_topic', 'aws_cloudwatch_event_rule'].includes(x.awsType))) {
      expect(r.attributes.tags, r.address).toEqual({ 'hauntedcloud:decoy': 'true' });
    }
    const version = resources.find((r) => r.awsType === 'aws_secretsmanager_secret_version');
    expect(version?.attributes.secret_string).toEqual({ redacted: true, ref: 'data.aws_secretsmanager_random_password.decoy_secret_task' });
    expect(version?.refs.secret_id).toEqual(['aws_secretsmanager_secret.decoy_secret_task']);
  });

  it('writes literal ARNs in the holder policy and the topic policy, and grants the decoy only', () => {
    const resources = proposalOf().ops.flatMap((op) => (op.op === 'add-resource' ? [op.resource] : []));
    const policy = resources.find((r) => r.awsType === 'aws_iam_role_policy');
    expect(policy?.refs.role).toEqual(['aws_iam_role.task']);
    expect(JSON.parse(String(policy?.attributes.policy))).toEqual({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: 'arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/db-admin-backup-*' }],
    });
    const topicPolicy = resources.find((r) => r.awsType === 'aws_sns_topic_policy');
    const statement = (JSON.parse(String(topicPolicy?.attributes.policy)) as { Statement: Array<Record<string, unknown>> }).Statement[0];
    expect(statement).toMatchObject({
      Principal: { Service: 'events.amazonaws.com' },
      Action: 'sns:Publish',
      Resource: 'arn:aws:sns:us-east-1:123456789012:decoy-secret-task-alerts',
      Condition: { ArnEquals: { 'aws:SourceArn': 'arn:aws:events:us-east-1:123456789012:rule/decoy-secret-task-alarm' } },
    });
    const rule = resources.find((r) => r.awsType === 'aws_cloudwatch_event_rule');
    expect(rule?.attributes.state).toBe('ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS');
    const pattern = JSON.parse(String(rule?.attributes.event_pattern)) as { source: string[]; detail: { eventName: string[]; requestParameters: unknown } };
    expect(pattern.source).toEqual(['aws.secretsmanager']);
    expect(pattern.detail.eventName).toContain('GetSecretValue');
    expect(pattern.detail.requestParameters).toEqual({ secretId: [{ wildcard: '*lab/prod/db-admin-backup*' }] });
  });

  it('suggests the name, account id and Region from the plan and lists the optional email', () => {
    const p = proposalOf();
    const by = (n: string) => p.parameters.find((x) => x.name === n);
    expect(by('name')).toMatchObject({ kind: 'secret-name', value: 'lab/prod/db-admin-backup', suggested: true, required: true });
    expect(by('accountId')).toMatchObject({ kind: 'account-id', value: '123456789012', suggested: true });
    expect(by('region')).toMatchObject({ kind: 'region', value: 'us-east-1', suggested: true });
    expect(by('alertEmail')).toMatchObject({ kind: 'email', required: false });
    expect(by('alertEmail')?.value).toBeUndefined();
    expect(by('s3_bucket_name')).toBeUndefined(); // the lab has a trail
  });

  it('uses a typed name and adds an email subscription only when an alert email is given', () => {
    const id = proposalOf().id;
    const typed = proposalOf(undefined, { [id]: { name: 'lab/prod/backup-admin', alertEmail: 'soc@example.com' } });
    const resources = typed.ops.flatMap((op) => (op.op === 'add-resource' ? [op.resource] : []));
    expect(resources.find((r) => r.awsType === 'aws_secretsmanager_secret')?.attributes.name).toBe('lab/prod/backup-admin');
    expect(resources.find((r) => r.awsType === 'aws_sns_topic_subscription')?.attributes).toMatchObject({ protocol: 'email', endpoint: 'soc@example.com' });
    expect(addresses(proposalOf())).not.toContain('aws_sns_topic_subscription.decoy_secret_task_alerts');
    const bad = proposalOf(undefined, { [id]: { alertEmail: 'not an email' } });
    expect(bad.parameters.find((x) => x.name === 'alertEmail')?.error).toBeDefined();
  });

  it('rejects a name that equals or starts the name of a real secret (name-collision), and accepts a longer name', () => {
    const id = proposalOf().id;
    for (const name of ['lab/prod/partner-keys', 'lab/prod/partner']) {
      const s = suggest(undefined, { [id]: { name } });
      expect(s.status, name).toBe('rejected');
      expect(s.reason, name).toBe('name-collision');
      expect(s.plan.proposals[0]?.ops).toEqual([]);
    }
    expect(suggest(undefined, { [id]: { name: 'lab/prod/partner-keys-2' } }).status).toBe('ready');
  });

  it('is needs-parameters when the Region or the account id is not stated or not single, and never defaults them', () => {
    const noRegion = suggest((r) => r.map((x) => ({ ...x, providerRegion: undefined })));
    expect(noRegion.status).toBe('needs-parameters');
    const region = noRegion.plan.proposals[0]?.parameters.find((p) => p.name === 'region');
    expect(region?.value).toBeUndefined();
    expect(region?.suggestion).toBeUndefined();
    expect(noRegion.plan.proposals[0]?.text).toContain('<REGION>');
    expect(noRegion.paths).toEqual([]);

    const twoAccounts = suggest((r) => [...r, raw('aws_ssm_parameter.other', { description: 'arn:aws:iam::999999999999:role/other' })]);
    expect(twoAccounts.status).toBe('needs-parameters');
    const account = twoAccounts.plan.proposals[0]?.parameters.find((p) => p.name === 'accountId');
    expect(account?.value).toBeUndefined();
    expect(account?.choices).toEqual(['123456789012', '999999999999']);
    expect(twoAccounts.plan.proposals[0]?.text).toContain('<ACCOUNT_ID>');
  });

  it('omits the holder policy when the holder already has an unconditional allow (already-readable)', () => {
    const s = suggest((r) => [
      ...r,
      raw('aws_iam_role_policy.task_admin', { name: 'task-admin', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }) }, { role: ['aws_iam_role.task'] }),
    ]);
    expect(s.status).toBe('ready');
    const p = s.plan.proposals[0] as Proposal;
    expect(addresses(p)).not.toContain('aws_iam_role_policy.decoy_secret_task');
    expect(addresses(p)).toContain('aws_secretsmanager_secret.decoy_secret_task');
    expect(s.detectedAtStep).toBe(4);
  });

  it('renders a unified diff with the .tf source, and a labelled snippet without it', () => {
    const diff = proposalOf();
    expect(diff.mode).toBe('diff');
    expect(diff.text).toContain('+resource "aws_secretsmanager_secret" "decoy_secret_task" {');
    expect(diff.text).toContain('+data "aws_secretsmanager_random_password" "decoy_secret_task" {');
    expect(diff.text).toContain('+  secret_string = data.aws_secretsmanager_random_password.decoy_secret_task.random_password');
    expect(diff.text).toMatch(/\+\s+"aws:SourceArn" = "arn:aws:events:us-east-1:123456789012:rule\/decoy-secret-task-alarm"/);
    const snippet = proposalOf(undefined, {}, false);
    expect(snippet.mode).toBe('snippet');
    expect(snippet.modeReason).toBe('not-found');
    expect(snippet.text).toContain('apply this to aws_iam_role.task in your Terraform');
    expect(snippet.text).toContain('data "aws_secretsmanager_random_password" "decoy_secret_task"');
  });

  it('writes no literal secret and no access key in any generated patch', () => {
    const typed = proposalOf();
    const withEmail = proposalOf(undefined, { [typed.id]: { alertEmail: 'soc@example.com' } });
    for (const p of [typed, withEmail, proposalOf(undefined, {}, false)]) {
      const everything = `${p.text}\n${JSON.stringify(p.ops)}\n${JSON.stringify(p.textPlan)}`;
      expect(everything).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/);
      expect(everything).not.toMatch(/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/);
      expect(everything).not.toMatch(/\bgh[pousr]_[A-Za-z0-9]{36,}\b/);
      expect(everything).not.toMatch(/(secret_string|password)\s*=\s*"/);
      expect(everything).not.toMatch(/"secret_string":"[^"]*"/);
    }
  });

  it('is deterministic and never mutates its input', () => {
    const ctx = labContext();
    const before = JSON.stringify(ctx.raw);
    const first = proposeDecoys(ctx, LAB_STEP);
    const second = proposeDecoys(ctx, LAB_STEP);
    expect(second).toEqual(first);
    expect(JSON.stringify(ctx.raw)).toBe(before);
  });

  it('rejects a step with no listed path and a step with no holder, and reads a choke step key too', () => {
    const ctx = labContext();
    const none = proposeDecoys(ctx, 'internet|data:x.y')[0];
    expect(none?.reason).toBe('no-holder');
    expect(none?.plan.proposals[0]?.ops).toEqual([]);
    expect(proposeDecoys(ctx, `${LAB_STEP.replace('|', '>')}>runs-as`)[0]?.holder).toBe('identity:aws_iam_role.task');
    expect(proposeDecoys(ctx, 'garbage')[0]?.reason).toBe('no-holder');
  });

  it('is rejected (provider-too-old) when a stated provider constraint allows a version before 5.27.0, and fine at the lab pin', () => {
    const old = suggest((r) => r.map((x) => ({ ...x, providerVersion: '~> 4.67' })));
    expect(old.reason).toBe('provider-too-old');
    expect(suggest((r) => r.map((x) => ({ ...x, providerVersion: '= 6.73.0' }))).status).toBe('ready');
    expect(allowsOlderThanMin('= 6.73.0')).toBe(false);
    expect(allowsOlderThanMin('6.73.0')).toBe(false);
    expect(allowsOlderThanMin('>= 5.27.0, < 7.0.0')).toBe(false);
    expect(allowsOlderThanMin('~> 5.27')).toBe(false);
    expect(allowsOlderThanMin('~> 5.20')).toBe(true);
    expect(allowsOlderThanMin('>= 4.0')).toBe(true);
    expect(allowsOlderThanMin('< 5.0')).toBe(true);
    expect(allowsOlderThanMin('>= 5.0, < 5.10')).toBe(true);
    expect(allowsOlderThanMin('>= 6.0, < 5.0')).toBe(false);
    expect(allowsOlderThanMin('latest')).toBeUndefined();
  });

  it('is a decoy generator: never in the fix set, never in a fix-all, and every other generator keeps its category', () => {
    expect(DECOY_GENERATOR_DESCRIPTORS.map((g) => [g.id, g.category])).toEqual([['decoy-secret', 'decoy']]);
    expect(FIX_GENERATORS.map((g) => g.id)).not.toContain('decoy-secret');
    expect(FIX_GENERATORS.every((g) => g.category === (g.hardening ? 'hardening' : 'fix'))).toBe(true);
    const plan = proposeFixes(labContext(), { kind: 'fixSet' });
    expect(plan.proposals.some((p) => p.generator === 'decoy-secret')).toBe(false);
    expect(() => proposeFixes(labContext(), { kind: 'decoy', key: LAB_STEP, decoyKind: 'decoy-secret' })).toThrow();
  });

  it('keeps the decoy name out of the Halloween vocabulary in engine output', () => {
    const s = suggest();
    // The tag key `hauntedcloud:decoy` is the product's own tag, not a theme name.
    expect(JSON.stringify(s).replaceAll('hauntedcloud:decoy', '')).not.toMatch(/lantern|jack-o|pumpkin|ghost|haunt/i);
  });
});
