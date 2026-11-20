import { scan, type AnalyzedScanResult } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import type { RawResource, RawValue } from '../../src/parsers/types';
import type { RemediationContext } from '../../src/remediation';
import { contextFromRaw, loadHouse, type LoadedHouse } from '../remediation/helpers';

/** Hand-written decoy resources placed on the Possessed Lab (a plan with the decoy data source cannot be planned offline). */
export const LAB_TASK_ROLE = 'aws_iam_role.task';
export const DECOY_NAME = 'lab/prod/db-admin-backup';
export const DECOY_SECRET = 'aws_secretsmanager_secret.decoy_secret_task';
export const DECOY_NODE = `secret:${DECOY_SECRET}`;
export const HOLDER_NODE = `identity:${LAB_TASK_ROLE}`;
const SRC = { file: 'decoy-test.tf', line: 0 };
const TAGS: Record<string, RawValue> = { 'hauntedcloud:decoy': 'true' };

const raw = (address: string, attributes: Record<string, RawValue>, refs: Record<string, string[]> = {}): RawResource => ({
  address,
  awsType: address.split('.')[0] as string,
  attributes,
  refs,
  source: SRC,
  providerRegion: 'us-east-1',
});

export interface DecoyOptions {
  /** Holder policy for the decoy (default: the task role may read it). */
  holderPolicy?: boolean;
  ruleState?: string;
  eventNames?: string[];
  /** `secretId` filter entries; default a wildcard of the decoy name. */
  secretIdFilter?: RawValue[] | 'none';
  topicPolicy?: 'ok' | 'none' | 'other-rule' | 'any-rule-glob' | 'unconditional';
  target?: boolean;
  /** Replace the whole event pattern with this raw value (for Unknown tests). */
  pattern?: RawValue;
  ruleName?: string | 'none';
  bus?: string;
}

export function decoyRaws(o: DecoyOptions = {}): RawResource[] {
  const name = DECOY_NAME;
  const eventNames = o.eventNames ?? ['GetSecretValue', 'BatchGetSecretValue', 'DescribeSecret'];
  const detail: Record<string, unknown> = { eventSource: ['secretsmanager.amazonaws.com'], eventName: eventNames };
  if (o.secretIdFilter !== 'none') detail.requestParameters = { secretId: o.secretIdFilter ?? [{ wildcard: `*${name}*` }] };
  const pattern = JSON.stringify({ source: ['aws.secretsmanager'], 'detail-type': ['AWS API Call via CloudTrail'], detail });
  const ruleName = o.ruleName ?? 'decoy-secret-task-alarm';
  const out: RawResource[] = [
    raw(DECOY_SECRET, { name, tags: TAGS }),
    raw('aws_secretsmanager_secret_version.decoy_secret_task', { secret_string: { redacted: true, ref: 'data.aws_secretsmanager_random_password.decoy_secret_task' } }, { secret_id: [DECOY_SECRET] }),
    raw('aws_sns_topic.decoy_secret_task_alerts', { name: 'decoy-secret-task-alerts', tags: TAGS }),
    raw('aws_cloudwatch_event_rule.decoy_secret_task_alarm', {
      ...(ruleName === 'none' ? {} : { name: ruleName }),
      state: o.ruleState ?? 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS',
      event_pattern: o.pattern ?? pattern,
      tags: TAGS,
      ...(o.bus === undefined ? {} : { event_bus_name: o.bus }),
    }),
  ];
  if (o.holderPolicy !== false) {
    out.push(
      raw(
        'aws_iam_role_policy.decoy_secret_task',
        {
          name: 'decoy-secret-task',
          policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: `arn:aws:secretsmanager:us-east-1:123456789012:secret:${name}-*` }],
          }),
        },
        { role: [LAB_TASK_ROLE] },
      ),
    );
  }
  if (o.target !== false) {
    out.push(raw('aws_cloudwatch_event_target.decoy_secret_task_alarm', { target_id: 'alerts' }, { rule: ['aws_cloudwatch_event_rule.decoy_secret_task_alarm'], arn: ['aws_sns_topic.decoy_secret_task_alerts'] }));
  }
  const sourceByMode: Record<string, string | undefined> = {
    ok: `arn:aws:events:us-east-1:123456789012:rule/${ruleName}`,
    'other-rule': 'arn:aws:events:us-east-1:123456789012:rule/someone-elses-rule',
    'any-rule-glob': 'arn:aws:events:us-east-1:123456789012:rule/decoy-*',
  };
  const mode = o.topicPolicy ?? 'ok';
  if (mode !== 'none') {
    const statement: Record<string, unknown> = { Effect: 'Allow', Principal: { Service: 'events.amazonaws.com' }, Action: 'sns:Publish', Resource: 'arn:aws:sns:us-east-1:123456789012:decoy-secret-task-alerts' };
    if (mode !== 'unconditional') statement.Condition = { ArnEquals: { 'aws:SourceArn': sourceByMode[mode] } };
    out.push(raw('aws_sns_topic_policy.decoy_secret_task_alerts', { policy: JSON.stringify({ Version: '2012-10-17', Statement: [statement] }) }, { arn: ['aws_sns_topic.decoy_secret_task_alerts'] }));
  }
  return out;
}

/** A remediation context for the Possessed Lab with its `main.tf`, after `edit` changed the raw resources. */
export function labContext(edit: (raw: RawResource[]) => RawResource[] = (r) => r, withSource = true): RemediationContext {
  const loaded = loadHouse('possessed-lab');
  return contextFromRaw(edit(loaded.raw.map((r) => structuredClone(r))), loaded, loaded.requiredAccess, withSource ? loaded.tf : undefined);
}
/** Change the attributes of `aws_cloudtrail.main` (merged over the plan's attributes). */
export const editTrail =
  (attributes: Record<string, RawValue>) =>
  (raw: RawResource[]): RawResource[] =>
    raw.map((r) => (r.address === 'aws_cloudtrail.main' ? { ...r, attributes: { ...r.attributes, ...attributes } } : r));
export const removeTrails = (raw: RawResource[]): RawResource[] => raw.filter((r) => r.awsType !== 'aws_cloudtrail');
export const LAB_STEP = 'entry:aws_lb.web|compute:aws_ecs_service.legacy';

export interface LabScan {
  loaded: LoadedHouse;
  raw: RawResource[];
  result: AnalyzedScanResult;
}
/** The Possessed Lab with extra raw resources (and optionally edited existing ones), scanned like the app does. */
export function labScan(extra: readonly RawResource[] = [], edit: (raw: RawResource[]) => RawResource[] = (r) => r): LabScan {
  const loaded = loadHouse('possessed-lab');
  const raws = edit([...loaded.raw, ...extra]);
  const mapped = mapAndLink(raws, loaded.mapOptions);
  return { loaded, raw: raws, result: scan({ resources: mapped.resources, requiredAccess: loaded.requiredAccess }) };
}
