/**
 * The text of detection coverage (detection-coverage.md, "UI wording"), keyed by the engine's ids. The engine decides
 * every value; this file only says it in words. Meaning is always in text, never in colour or an icon alone.
 */
import type { PathDetection, Reason, SourceId } from '@hauntedcloud/engine';

export type LoggedState = boolean | null;

export const SOURCE_TEXT: Readonly<Record<SourceId, string>> = {
  'cloudtrail-mgmt': 'CloudTrail management events',
  'cloudtrail-data': 'CloudTrail data events',
  'vpc-flow': 'VPC flow logs',
  'apigw-access': 'API Gateway access logs',
  'bedrock-invocation': 'Bedrock model invocation logging',
};

export const REASON_TEXT: Readonly<Record<Reason, string>> = {
  covered: 'a log in the plan records it',
  'no-source': 'no log in the plan records it',
  'source-disabled': 'the trail that could record it is disabled',
  'scope-mismatch': 'the logging in the plan does not cover this resource or direction',
  'region-unknown': 'the Region of the trail or of the resource is not stated in the plan',
  'unverified-mapping': 'AWS documentation does not say which log records this kind of step',
  'unknown-config': 'a logging setting in the plan is unknown or cannot be evaluated',
  'external-config': 'only a trail outside the plan (an organization trail) could record it',
};

export const LABEL_TEXT: Readonly<Record<NonNullable<PathDetection['label']>, string>> = {
  'silent end to end': 'Silent end to end',
  'visibility unknown': 'Visibility unknown',
  'partly visible': 'Partly visible',
};

/** The badge text and a distinct shape per state (the shape is decoration; the text carries the meaning). */
export const LOGGED_BADGE: Readonly<Record<'true' | 'false' | 'null', { text: string; icon: string }>> = {
  true: { text: 'Logged', icon: '●' },
  false: { text: 'Not logged', icon: '▲' },
  null: { text: 'Unknown', icon: '◆' },
};

export const loggedBadge = (logged: LoggedState): { text: string; icon: string } => LOGGED_BADGE[logged === null ? 'null' : logged ? 'true' : 'false'];

export const sourcesText = (sources: readonly SourceId[]): string => sources.map((s) => SOURCE_TEXT[s]).join(', ');

/** `Stealth 67%`: the share of steps that are provably not logged. */
export const stealthText = (stealth: number): string => `Stealth ${Math.round(stealth * 100)}%`;

export const labelText = (label: PathDetection['label']): string | null => (label === null ? null : LABEL_TEXT[label]);

/** `First seen at step 5 of 5`, or why no step is seen. */
export function firstSeenText(path: Pick<PathDetection, 'firstLoggedStep' | 'unknownSteps' | 'steps'>): string {
  if (path.firstLoggedStep !== null) return `First seen at step ${path.firstLoggedStep} of ${path.steps.length}`;
  return path.unknownSteps === 0 ? 'Never seen in the logs' : 'Not seen in the logs we can confirm';
}

/** The text of a step state for a list: `Step 2: Unknown (reason)`. */
export function stepStateText(logged: LoggedState, sources: readonly SourceId[], reason: Reason): string {
  const badge = loggedBadge(logged);
  if (logged === true) return `${badge.text}: ${sourcesText(sources)}`;
  return `${badge.text}: ${REASON_TEXT[reason]}`;
}

export const ALERT_BADGE = 'May be alerted';

/** The second metric of a path (decoys.md): `Alarm at step 4 of 5`, `May alert at step 2 of 5`, or `No alarm`. */
export function alarmText(path: Pick<PathDetection, 'firstAlertedStep' | 'firstAlertedBasis' | 'steps'>): string {
  if (path.firstAlertedStep === null) return 'No alarm';
  return `${path.firstAlertedBasis === 'may-alert' ? 'May alert' : 'Alarm'} at step ${path.firstAlertedStep} of ${path.steps.length}`;
}

/** One value of the decoy before and after report: `First seen at step 4 of 5` or `Not seen in the logs we can confirm`. */
export const seenAtText = (step: number | null, total: number): string => (step === null ? 'Not seen in the logs we can confirm' : `First seen at step ${step} of ${total}`);
/** `Alarm at step 4 of 5` or `No alarm`. */
export const alarmAtText = (step: number | null, total: number): string => (step === null ? 'No alarm' : `Alarm at step ${step} of ${total}`);

/** The words of a decoy `gain` value (engine: new, earlier, same, later). */
export const GAIN_TEXT: Readonly<Record<'new' | 'earlier' | 'same' | 'later', string>> = { new: 'new', earlier: 'earlier', same: 'no change', later: 'later' };
