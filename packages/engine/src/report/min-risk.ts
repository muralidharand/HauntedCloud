/**
 * `--min-risk` filter (cli-and-pr-bot.md): paths with `risk.score` below the cutoff are not counted and not
 * shown, and the outputs say how many were hidden. Severity is never changed.
 * No Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';

export function filterByMinRisk<T extends { risk: Pick<AttackPath['risk'], 'score'> }>(
  paths: readonly T[],
  minRisk: number | undefined,
): { shown: T[]; hidden: T[] } {
  if (minRisk === undefined) return { shown: [...paths], hidden: [] };
  return { shown: paths.filter((p) => p.risk.score >= minRisk), hidden: paths.filter((p) => p.risk.score < minRisk) };
}

/** "3 paths below risk 40 not shown"; empty when nothing is hidden. */
export function hiddenText(hidden: number, minRisk: number): string {
  if (hidden <= 0) return '';
  return `${hidden} ${hidden === 1 ? 'path' : 'paths'} below risk ${minRisk} not shown`;
}
