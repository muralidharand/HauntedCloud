/**
 * CloudTrail verdicts (.kiro/steering/detection-coverage.md, "CloudTrail region rule" and the
 * `cloudtrail-mgmt` / `cloudtrail-data` rows): per-trail verdicts, combined by one rule (any `true`;
 * else any `null`; else `false`). `false` only when the docs prove the event is not recorded (no
 * trail, disabled trail, management events excluded, no matching selector); anything the engine
 * cannot evaluate is `null`. Pure and deterministic (trails are ordered by address).
 * No Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import type { CloudTrailFacts, DataSelector } from './facts-types';
import type { Reason } from './types';

export interface Verdict {
  logged: boolean | null;
  reason: Reason;
}

export interface Trail {
  address: string;
  facts: CloudTrailFacts;
}

/** Direction of the edge: a classified read or write, or `either` where the docs do not classify it. */
export type Direction = 'read' | 'write' | 'either';

/** The Region where IAM, STS and CloudFront events are recorded (docs: "Global service events"). */
export const GLOBAL_SERVICE_REGION = 'us-east-1';

const yes: Verdict = { logged: true, reason: 'covered' };
const no = (reason: Reason): Verdict => ({ logged: false, reason });
const unknown = (reason: Reason): Verdict => ({ logged: null, reason });

/** The common combiner: any `true`; else any `null`; else `false`. Empty input is `false` (`no-source`). */
export function combine(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.length === 0) return no('no-source');
  return verdicts.find((v) => v.logged === true) ?? verdicts.find((v) => v.logged === null) ?? (verdicts[0] as Verdict);
}

const sortTrails = (trails: readonly Trail[]): Trail[] => [...trails].sort((a, b) => compareStrings(a.address, b.address));

/** Checks every trail needs: logging on, not an organization trail. Undefined when the trail may record events. */
function usable(t: CloudTrailFacts): Verdict | undefined {
  if (t.enabled === false) return no('source-disabled');
  if (t.enabled === 'unknown') return unknown('unknown-config');
  if (t.organization !== false) return unknown('external-config');
  return undefined;
}

/** Region coverage for a regional service: `eventRegion` is the Region of the target resource. */
function regionalCoverage(t: CloudTrailFacts, eventRegion: string | undefined): Verdict | undefined {
  if (t.multiRegion === true) return undefined;
  if (t.multiRegion === 'unknown') return unknown('unknown-config');
  if (t.homeRegion === undefined || eventRegion === undefined) return unknown('region-unknown');
  return t.homeRegion === eventRegion ? undefined : no('scope-mismatch');
}

export type ManagementScope = 'regional' | 'iam' | 'sts';

/**
 * Coverage of IAM or STS events. Multi-region: needs global service events on (docs: required).
 * IAM, single-region: a trail whose home Region is `us-east-1` with global service events on.
 * STS, single-region: always `null`, because a call through a regional endpoint is delivered only
 * by the trail of that Region and the edge does not name the endpoint.
 */
function globalCoverage(t: CloudTrailFacts, scope: 'iam' | 'sts'): Verdict | undefined {
  if (t.multiRegion === 'unknown') return unknown('unknown-config');
  if (t.multiRegion === true) return t.globalServiceEvents === true ? undefined : unknown('unknown-config');
  if (scope === 'sts') return unknown('region-unknown');
  if (t.homeRegion !== GLOBAL_SERVICE_REGION) return unknown('region-unknown');
  return t.globalServiceEvents === true ? undefined : unknown('unknown-config');
}

/** Does the selector's `read_write_type` cover the direction? Undefined when it does. */
function directionCoverage(readWrite: DataSelector['readWrite'], direction: Direction): Verdict | undefined {
  if (readWrite === 'unknown') return unknown('unknown-config');
  if (readWrite === 'All') return undefined;
  if (direction === 'either') return unknown('unknown-config');
  const covers = (readWrite === 'ReadOnly') === (direction === 'read');
  return covers ? undefined : no('scope-mismatch');
}

export interface ManagementEvent {
  scope: ManagementScope;
  direction: Direction;
  /** Region of the target resource (regional services); stated only. */
  region?: string | undefined;
}

/** `cloudtrail-mgmt`: does any trail record this management event? */
export function cloudtrailManagement(trails: readonly Trail[], event: ManagementEvent): Verdict {
  const verdicts = sortTrails(trails).map(({ facts: t }): Verdict => {
    const base = usable(t);
    if (base !== undefined) return base;
    if (t.management.included === false) return no('scope-mismatch');
    if (t.management.included === 'unknown' || !t.management.evaluable) return unknown('unknown-config');
    const region = event.scope === 'regional' ? regionalCoverage(t, event.region) : globalCoverage(t, event.scope);
    if (region !== undefined) return region;
    return directionCoverage(t.management.readWrite, event.direction) ?? yes;
  });
  return combine(verdicts);
}

export type DataType = DataSelector['type'];

export interface DataEvent {
  type: DataType;
  /** Bucket, function or table name; undefined when not stated (then selectors cannot be compared). */
  name: string | undefined;
  direction: Direction;
  /** Region of the target resource; stated only. */
  region?: string | undefined;
}

type Match = 'full' | 'partial' | 'none' | 'unknown';

/** How one selector ARN relates to the target resource. */
function matchArn(type: DataType, arn: string, target: DataEvent): Match {
  if (target.name === undefined) return 'unknown';
  switch (type) {
    case 'S3': {
      const m = /^arn:aws[a-z-]*:s3:::([^/]+)(?:\/(.*))?$/.exec(arn);
      if (m === null) return 'unknown';
      if (m[1] !== target.name) return 'none';
      return m[2] === undefined || m[2] === '' ? 'full' : 'partial';
    }
    case 'Lambda': {
      const m = /^arn:aws[a-z-]*:lambda:([^:]*):[^:]*:function:([^:]+)(:.+)?$/.exec(arn);
      if (m === null) return 'unknown';
      if (m[2] !== target.name) return 'none';
      if (m[1] !== undefined && m[1] !== '' && target.region !== undefined && m[1] !== target.region) return 'none';
      return m[3] === undefined ? 'full' : 'partial';
    }
    case 'DynamoDB': {
      const m = /^arn:aws[a-z-]*:dynamodb:([^:]*):[^:]*:table\/([^/]+)(\/.+)?$/.exec(arn);
      if (m === null) return 'unknown';
      if (m[2] !== target.name) return 'none';
      if (m[1] !== undefined && m[1] !== '' && target.region !== undefined && m[1] !== target.region) return 'none';
      return m[3] === undefined ? 'full' : 'partial';
    }
    case 'BedrockAgentAlias':
      // The plan has no agent alias ARN to compare with.
      return 'unknown';
  }
}

function selectorVerdict(s: DataSelector, target: DataEvent): Verdict {
  if (!s.evaluable || s.scope === 'unknown') return unknown('unknown-config');
  if (s.scope !== 'all') {
    const matches = s.scope.prefixes.map((p) => matchArn(s.type, p, target));
    if (matches.includes('full')) {
      // covered by scope: fall through to the direction check
    } else if (matches.includes('partial') || matches.includes('unknown')) {
      return unknown('unknown-config');
    } else {
      return no('scope-mismatch');
    }
  }
  return directionCoverage(s.readWrite, target.direction) ?? yes;
}

/** `cloudtrail-data`: does any trail record this data event? */
export function cloudtrailData(trails: readonly Trail[], event: DataEvent): Verdict {
  const verdicts = sortTrails(trails).map(({ facts: t }): Verdict => {
    const base = usable(t);
    if (base !== undefined) return base;
    const region = regionalCoverage(t, event.region);
    if (region !== undefined) return region;
    if (t.dataSelectors === 'unknown') return unknown('unknown-config');
    const mine = t.dataSelectors.filter((s) => s.type === event.type);
    if (mine.length === 0) return no('no-source');
    return combine(mine.map((s) => selectorVerdict(s, event)));
  });
  return combine(verdicts);
}

/**
 * The Lambda function URL and Bedrock agent rows prove `false` only: `false` when no enabled trail
 * has a data selector of the type, otherwise `null` (the docs do not say the selector covers the event).
 */
export function cloudtrailDataAbsence(trails: readonly Trail[], type: DataType): Verdict {
  const verdicts = sortTrails(trails).map(({ facts: t }): Verdict => {
    const base = usable(t);
    if (base !== undefined) return base;
    if (t.dataSelectors === 'unknown') return unknown('unknown-config');
    return t.dataSelectors.some((s) => s.type === type) ? unknown('unverified-mapping') : no('no-source');
  });
  return combine(verdicts);
}
