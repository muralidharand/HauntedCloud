/**
 * Provider version rule (.kiro/steering/decoys.md, "Alert wiring"): the `state` argument of
 * `aws_cloudwatch_event_rule` needs AWS provider 5.27.0 or later. A stated constraint that allows an older version
 * makes the proposal `rejected` (`provider-too-old`). A constraint this reader cannot parse is not a rejection
 * (the rule only acts on what the plan states). Pure; no Node-only APIs.
 */
import type { RawResource } from '../parsers/types';
export const MIN_PROVIDER_VERSION = '5.27.0';
type Version = [number, number, number];
const parseVersion = (text: string): Version | undefined => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?$/.exec(text.trim());
  return m === null ? undefined : [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
};
const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const MIN = parseVersion(MIN_PROVIDER_VERSION) as Version;
/** The smallest version a `~>` constraint stops before (`~> 5.27` stops before 6.0.0, `~> 5.27.1` before 5.28.0). */
function pessimisticUpper(text: string, v: Version): Version {
  const parts = text.trim().replace(/^v/, '').split('.').length;
  return parts >= 3 ? [v[0], v[1] + 1, 0] : [v[0] + 1, 0, 0];
}
/**
 * True when some version below 5.27.0 satisfies every clause of the constraint. `undefined` when it cannot tell
 * (an unparseable clause).
 */
export function allowsOlderThanMin(constraint: string): boolean | undefined {
  let lower: Version | undefined; // inclusive lower bound
  let upper: Version | undefined; // exclusive upper bound
  const raiseLower = (v: Version): void => {
    if (lower === undefined || compare(v, lower) > 0) lower = v;
  };
  const lowerUpper = (v: Version): void => {
    if (upper === undefined || compare(v, upper) < 0) upper = v;
  };
  for (const clause of constraint.split(',').map((c) => c.trim()).filter((c) => c.length > 0)) {
    const m = /^(=|!=|>=|<=|>|<|~>)?\s*(.+)$/.exec(clause);
    const version = m === null ? undefined : parseVersion(m[2] as string);
    if (m === null || version === undefined) return undefined;
    const op = m[1] ?? '=';
    if (op === '=') {
      raiseLower(version);
      lowerUpper([version[0], version[1], version[2] + 1]);
    } else if (op === '>=') raiseLower(version);
    else if (op === '>') raiseLower([version[0], version[1], version[2] + 1]);
    else if (op === '<') lowerUpper(version);
    else if (op === '<=') lowerUpper([version[0], version[1], version[2] + 1]);
    else if (op === '~>') {
      raiseLower(version);
      lowerUpper(pessimisticUpper(m[2] as string, version));
    }
    // `!=` excludes one version: it never makes an old version impossible by itself.
  }
  const floor: Version = lower ?? [0, 0, 0];
  if (upper !== undefined && compare(upper, floor) <= 0) return false; // empty range: nothing is allowed
  return compare(floor, MIN) < 0;
}
/** The raw resource of the plan that states a provider constraint that allows an older version, if any. */
export function providerTooOld(raws: readonly RawResource[]): string | undefined {
  const constraints = [...new Set(raws.map((r) => r.providerVersion).filter((v): v is string => v !== undefined))].sort();
  return constraints.find((c) => allowsOlderThanMin(c) === true);
}
