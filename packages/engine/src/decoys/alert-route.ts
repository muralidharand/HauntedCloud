/**
 * `alertWired` (.kiro/steering/decoys.md, "Alert wiring"): is there a rule, a target and a topic policy that
 * would tell someone when the decoy is touched? Facts only; the pattern of a rule is read in this module and
 * nowhere else. Pure; no Node-only APIs.
 *
 * Returns true only when the touch step is recorded and every link exists; false when a link is missing;
 * null when a needed fact is unknown. Subscribers are not part of it (the `no-subscriber` warning is separate).
 */
import type { AlertRouteFacts, EventPattern, EventRuleFacts } from '../detection/facts-types';
import type { NormalizedResource } from '../graph/model';
import { nodeId } from '../graph/ids';
import { jsonencodeExpr } from './hcl';
import { constAttr, refAttr, tagsAttr, type Part } from './parts';
import type { DecoyKind } from './types';
export interface AlertRouteResource {
  /** Terraform address. */
  address: string;
  facts: AlertRouteFacts;
}
/** What the alarm of one decoy kind must match. */
export interface AlarmSpec {
  source: string;
  detailType: string;
  eventSource: string;
  /** The rule state the events need to reach the rule (read-only management events need the all-events state). */
  state: EventRuleFacts['state'];
  /** An event name the pattern must include (the decoy is touched by it). */
  eventName: string;
  /** All event names the generated rule lists. */
  eventNames: readonly string[];
  /** Path of the identifier filter inside `detail`. */
  idField: string;
}
export const ALARM_SPECS: Readonly<Record<DecoyKind, AlarmSpec>> = {
  'decoy-secret': {
    source: 'aws.secretsmanager',
    detailType: 'AWS API Call via CloudTrail',
    eventSource: 'secretsmanager.amazonaws.com',
    state: 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS',
    eventName: 'GetSecretValue',
    eventNames: ['GetSecretValue', 'BatchGetSecretValue', 'DescribeSecret'],
    idField: 'secretId',
  },
};
/** The alert route resources of a mapped plan, sorted by address. */
export function alertRoutesOf(resources: readonly NormalizedResource[]): AlertRouteResource[] {
  const out: AlertRouteResource[] = [];
  for (const r of resources) {
    const logging = r.detection?.logging;
    if (logging === undefined) continue;
    if (logging.kind === 'event-rule' || logging.kind === 'sns-topic' || logging.kind === 'sns-topic-policy') out.push({ address: r.address, facts: logging });
  }
  return out.sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
}
type Tri = 'yes' | 'no' | 'unknown';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** `*` matches any run, `?` one character (EventBridge wildcard and IAM glob style). */
function glob(pattern: string, text: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 's').test(text);
}
/** A pattern field: absent means no constraint; a list must hold the value; anything else cannot match. */
function listHas(field: unknown, value: string): Tri {
  if (field === undefined) return 'yes';
  if (!Array.isArray(field)) return 'unknown';
  return field.some((v) => v === value) ? 'yes' : 'no';
}
/** The identifier filter: absent matches everything; entries may be strings, `wildcard` or `prefix` matchers. */
function idMatches(field: unknown, name: string): Tri {
  if (field === undefined) return 'yes';
  if (!Array.isArray(field)) return 'unknown';
  for (const entry of field) {
    if (typeof entry === 'string') {
      if (entry === name) return 'yes';
    } else if (isRecord(entry)) {
      if (typeof entry.wildcard === 'string' && glob(entry.wildcard, name)) return 'yes';
      if (typeof entry.prefix === 'string' && name.startsWith(entry.prefix)) return 'yes';
    } else return 'unknown';
  }
  return 'no';
}
function patternMatches(pattern: EventPattern, spec: AlarmSpec, name: string): Tri {
  if ('$or' in pattern) return 'unknown';
  const detail = pattern.detail;
  if (detail !== undefined && !isRecord(detail)) return 'unknown';
  if (isRecord(detail) && '$or' in detail) return 'unknown';
  const request = isRecord(detail) ? detail.requestParameters : undefined;
  if (request !== undefined && (!isRecord(request) || '$or' in request)) return 'unknown';
  const checks: Tri[] = [
    listHas(pattern.source, spec.source),
    listHas(pattern['detail-type'], spec.detailType),
    listHas(isRecord(detail) ? detail.eventSource : undefined, spec.eventSource),
    listHas(isRecord(detail) ? detail.eventName : undefined, spec.eventName),
    idMatches(isRecord(request) ? request[spec.idField] : undefined, name),
  ];
  if (checks.includes('no')) return 'no';
  return checks.includes('unknown') ? 'unknown' : 'yes';
}
/** Does a topic policy let the events service publish from the rule? */
function policyAllows(allowed: readonly string[] | 'unknown', ruleName: string | undefined): Tri {
  if (allowed === 'unknown') return 'unknown';
  if (allowed.includes('*')) return 'yes';
  if (allowed.length === 0) return 'no';
  if (ruleName === undefined) return 'unknown';
  for (const arn of allowed) {
    const m = /^arn:aws[a-z-]*:events:[^:]*:[^:]*:rule\/(.+)$/.exec(arn);
    if (m !== null && glob(m[1] as string, ruleName)) return 'yes';
  }
  return 'no';
}
function routeFrom(rule: AlertRouteResource & { facts: EventRuleFacts }, routes: readonly AlertRouteResource[]): Tri {
  let result: Tri = 'no';
  for (const target of rule.facts.targets) {
    if (target.topic === 'unknown') {
      result = 'unknown';
      continue;
    }
    const topic = routes.find((r) => r.address === target.topic && r.facts.kind === 'sns-topic');
    if (topic === undefined) continue; // a topic outside the plan cannot be checked
    const policies = routes.filter((r) => r.facts.kind === 'sns-topic-policy' && r.facts.topic === target.topic);
    for (const policy of policies) {
      if (policy.facts.kind !== 'sns-topic-policy') continue;
      const verdict = policyAllows(policy.facts.allowsEventsFrom, rule.facts.name);
      if (verdict === 'yes') return 'yes';
      if (verdict === 'unknown') result = 'unknown';
    }
  }
  return result;
}
export interface AlarmTarget {
  kind: DecoyKind;
  /** The decoy secret name (the identifier the rule filters on). */
  name: string;
}
/** See the module comment. `loggedTouch` is `logged` of the decoy's touch step. */
export function alertWired(target: AlarmTarget, routes: readonly AlertRouteResource[], loggedTouch: boolean | null): boolean | null {
  if (loggedTouch !== true) return false;
  const spec = ALARM_SPECS[target.kind];
  let unknown = false;
  for (const r of routes) {
    if (r.facts.kind !== 'event-rule') continue;
    const rule = r as AlertRouteResource & { facts: EventRuleFacts };
    if (rule.facts.bus !== 'default') continue;
    if (rule.facts.state === 'unknown') {
      unknown = true;
      continue;
    }
    if (rule.facts.state !== spec.state) continue;
    if (rule.facts.pattern === 'unknown') {
      unknown = true;
      continue;
    }
    const matches = patternMatches(rule.facts.pattern, spec, target.name);
    if (matches === 'no') continue;
    const reaches = routeFrom(rule, routes);
    if (matches === 'yes' && reaches === 'yes') return true;
    if (matches === 'unknown' ? reaches !== 'no' : reaches === 'unknown') unknown = true;
  }
  return unknown ? null : false;
}
export interface AlertRouteArgs {
  kind: DecoyKind;
  /** Terraform label of the decoy (`decoy_secret_task`); the alert resources are `<label>_alerts` and `<label>_alarm`. */
  label: string;
  /** Short label for names (`secret-task`): `decoy-<short>-alerts` and `decoy-<short>-alarm`. */
  short: string;
  /** The decoy's name (the alarm's identifier filter). */
  name: string;
  account: string;
  region: string;
  /** Adds an email subscription to the topic when set. */
  email?: string;
}
/** The pattern of the generated rule: one source of truth for the text and for the model. */
export function alarmPattern(kind: DecoyKind, name: string): Record<string, unknown> {
  const spec = ALARM_SPECS[kind];
  return {
    source: [spec.source],
    'detail-type': [spec.detailType],
    detail: {
      eventSource: [spec.eventSource],
      eventName: [...spec.eventNames],
      requestParameters: { [spec.idField]: [{ wildcard: `*${name}*` }] },
    },
  };
}
/**
 * The alert route resources of a decoy (topic, topic policy, rule, target, optional subscription), with literal ARNs
 * built from the account id and Region the caller passes (never guessed here).
 */
export function buildAlertRoute(args: AlertRouteArgs): Part[] {
  const spec = ALARM_SPECS[args.kind];
  const topicLabel = `${args.label}_alerts`;
  const ruleLabel = `${args.label}_alarm`;
  const topicName = `decoy-${args.short}-alerts`;
  const ruleName = `decoy-${args.short}-alarm`;
  const topicAddress = `aws_sns_topic.${topicLabel}`;
  const ruleAddress = `aws_cloudwatch_event_rule.${ruleLabel}`;
  const topicArn = `arn:aws:sns:${args.region}:${args.account}:${topicName}`;
  const ruleArn = `arn:aws:events:${args.region}:${args.account}:rule/${ruleName}`;
  const policy = {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { Service: 'events.amazonaws.com' },
        Action: 'sns:Publish',
        Resource: topicArn,
        Condition: { ArnEquals: { 'aws:SourceArn': ruleArn } },
      },
    ],
  };
  const pattern = alarmPattern(args.kind, args.name);
  const parts: Part[] = [
    { block: 'resource', awsType: 'aws_sns_topic', label: topicLabel, attrs: [constAttr('name', topicName), tagsAttr()] },
    {
      block: 'resource',
      awsType: 'aws_sns_topic_policy',
      label: topicLabel,
      attrs: [refAttr('arn', topicAddress, `${topicAddress}.arn`), { name: 'policy', model: JSON.stringify(policy), hcl: { ref: jsonencodeExpr(policy) } }],
    },
    {
      block: 'resource',
      awsType: 'aws_cloudwatch_event_rule',
      label: ruleLabel,
      attrs: [
        constAttr('name', ruleName),
        constAttr('state', spec.state),
        { name: 'event_pattern', model: JSON.stringify(pattern), hcl: { ref: jsonencodeExpr(pattern) } },
        tagsAttr(),
      ],
    },
    {
      block: 'resource',
      awsType: 'aws_cloudwatch_event_target',
      label: ruleLabel,
      attrs: [constAttr('target_id', topicName), refAttr('rule', ruleAddress, `${ruleAddress}.name`), refAttr('arn', topicAddress, `${topicAddress}.arn`)],
    },
  ];
  if (args.email !== undefined) {
    parts.push({
      block: 'resource',
      awsType: 'aws_sns_topic_subscription',
      label: topicLabel,
      attrs: [refAttr('topic_arn', topicAddress, `${topicAddress}.arn`), constAttr('protocol', 'email'), constAttr('endpoint', args.email)],
    });
  }
  return parts;
}
/** Node id of a decoy secret resource (kept here so generators and analysis agree). */
export const decoySecretNodeId = (address: string): string => nodeId('secret', address);
