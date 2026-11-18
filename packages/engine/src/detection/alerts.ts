/**
 * GuardDuty alerts (.kiro/steering/detection-coverage.md, "Alerts"). A finding family is listed
 * only when the plan has a detector with `enable` true and a verified alert row matches the edge.
 * Alerts never change `logged`. No Node-only APIs.
 */
import type { Edge, Node } from '../graph/model';
import { compareStrings } from '../graph/ids';
import type { GuardDutyFacts } from './facts-types';
import { alertRowsFor } from './mappings';

/** True when at least one detector is known to be enabled (disabled, absent or Unknown list nothing). */
export function hasEnabledDetector(detectors: readonly GuardDutyFacts[]): boolean {
  return detectors.some((d) => d.enabled === true);
}

/** Sorted, de-duplicated finding families that may fire for the edge. */
export function alertsFor(edge: Edge, from: Node, to: Node, detectors: readonly GuardDutyFacts[]): string[] {
  if (!hasEnabledDetector(detectors)) return [];
  return [...new Set(alertRowsFor(edge, from, to).map((r) => r.family))].sort(compareStrings);
}
