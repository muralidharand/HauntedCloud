/**
 * Fail evaluation for `--fail-on` (cli-and-pr-bot.md, "Fail conditions"). Shared by the CLI and the action.
 * No Node-only APIs.
 */
import type { AnalyzedScanResult, AttackPath } from '../analysis/types';
import { filterByMinRisk } from '../report/min-risk';
import { pathSeverity } from './severity';
import type { ChangeReport } from './types';

export const FAIL_ON_VALUES = ['new-path', 'critical', 'high', 'never'] as const;
export type FailOn = (typeof FAIL_ON_VALUES)[number];

export type FailInput = { kind: 'diff'; report: ChangeReport } | { kind: 'scan'; scan: Pick<AnalyzedScanResult, 'attackPaths'> };

/** The paths the fail condition looks at: new paths on a diff, every listed path on a scan, after `--min-risk`. */
export function countedPaths(input: FailInput, minRisk?: number): AttackPath[] {
  const all = input.kind === 'diff' ? input.report.newPaths.map((c) => c.path) : input.scan.attackPaths;
  return filterByMinRisk(all, minRisk).shown;
}

/**
 * `new-path`: a counted new path or a newly reachable crown jewel (jewels are not filtered by risk; they carry
 * no score). A scan has no base, so `new-path` is false there (the CLI rejects it as a usage error).
 */
export function shouldFail(failOn: FailOn, input: FailInput, minRisk?: number): boolean {
  const counted = countedPaths(input, minRisk);
  switch (failOn) {
    case 'never':
      return false;
    case 'high':
      return counted.length > 0;
    case 'critical':
      return counted.some((p) => pathSeverity(p) === 'critical');
    case 'new-path':
      return input.kind === 'diff' && (counted.length > 0 || input.report.newlyReachableJewels.length > 0);
  }
}
