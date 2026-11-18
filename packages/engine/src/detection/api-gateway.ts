/**
 * API Gateway access log verdict (.kiro/steering/detection-coverage.md, `apigw-access` row).
 * Access logging is per stage: the attacker can call the quietest stage, so one stage without a
 * destination gives `false`. A plan with no stage for the API, or an Unknown value, gives `null`.
 * No Node-only APIs.
 */
import type { Verdict } from './cloudtrail';
import type { ApiStagesFacts } from './facts-types';

export function apiGatewayVerdict(facts: ApiStagesFacts | undefined): Verdict {
  if (facts === undefined || facts.stages.length === 0) return { logged: null, reason: 'unknown-config' };
  if (facts.stages.some((s) => s.accessLog === false)) return { logged: false, reason: 'no-source' };
  if (facts.stages.some((s) => s.accessLog === 'unknown')) return { logged: null, reason: 'unknown-config' };
  return { logged: true, reason: 'covered' };
}
