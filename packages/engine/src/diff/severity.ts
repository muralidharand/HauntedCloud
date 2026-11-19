/**
 * Path severity (cli-and-pr-bot.md, "Severity"): `critical` when every step of the path is certain,
 * `high` when the path exists only through at least one conditional step. Never from the risk score.
 * No Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';

export type Severity = 'critical' | 'high';

export const pathSeverity = (p: Pick<AttackPath, 'confidence'>): Severity => (p.confidence === 'certain' ? 'critical' : 'high');

/** Lower rank sorts first: `critical` before `high`. */
export const severityRank = (s: Severity): number => (s === 'critical' ? 0 : 1);
