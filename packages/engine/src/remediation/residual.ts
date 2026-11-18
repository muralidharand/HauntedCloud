/**
 * Residual steps: the part of a selection no generator can close. A residual step is a risk that stays,
 * reported with the ways to reduce it (remediation.md, "Residual steps and mitigations"). It is never
 * hidden and never claimed closed. The monitoring mitigation comes from the detection result of the step;
 * the decoy mitigation is listed as planned: nothing in the engine acts on it.
 *
 * No Node-only APIs.
 */
import { stepLogged } from '../analysis/collapse';
import type { FixEstimate } from '../analysis/fix-cost';
import { REASON_TEXT, SOURCE_LABELS } from '../detection/labels';
import type { SourceId } from '../detection/types';
import type { Edge } from '../graph/model';
import { compareStrings } from '../graph/ids';
import { edgeKey } from '../graph/serialize';
import type { RemediationContext } from './context';
import { visibilityCandidates } from './fixes/visibility/select';
import { proposalId } from './ids';
import type { Mitigation, ResidualStep } from './types';

const VULNERABILITY = /^vuln:/;

export interface ResidualInput {
  key: string;
  edges: readonly Edge[];
  estimate: FixEstimate;
  why: ResidualStep['why'];
}

/**
 * The monitoring mitigation from the detection result of the step (detection-coverage.md, "Visibility fixes"):
 * already recorded, a visibility fix when the step is not logged, or why it cannot be determined. GuardDuty alerts
 * are added to the text; they never change the state.
 */
export function monitoringFor(ctx: RemediationContext, edges: readonly Edge[]): Mitigation {
  const results = edges.map((e) => ctx.scan.detection.edges.find((d) => d.key === edgeKey(e)));
  const logged = stepLogged(edges);
  const decisive = results.find((r) => r?.logged === false) ?? results.find((r) => r?.logged === null) ?? results[0];
  const alerts = [...new Set(results.flatMap((r) => r?.alerts ?? []))].sort(compareStrings);
  const alertText = alerts.length === 0 ? '' : ` GuardDuty may alert (${alerts.join(', ')}).`;
  if (logged === true) {
    const sources = [...new Set(results.flatMap((r) => r?.sources ?? []))].sort(compareStrings) as SourceId[];
    return { kind: 'monitoring', text: `Already recorded by ${sources.map((s) => SOURCE_LABELS[s]).join(', ')}.${alertText}`, ref: 'detection-coverage', available: false };
  }
  if (logged === false) {
    const first = edges[0];
    const found = first === undefined ? undefined : visibilityCandidates(ctx, `${first.from}|${first.to}`).candidates[0];
    if (found !== undefined) {
      const placeholders = Object.fromEntries(found.draft.parameters.map((p) => [p.name, p.placeholder]));
      return {
        kind: 'monitoring',
        text: `${found.draft.build(placeholders).summary}${alertText}`,
        ref: found.generator,
        available: true,
        proposalId: proposalId(found.draft.site),
      };
    }
    return { kind: 'monitoring', text: `This step is not recorded in the logs and no change in the plan makes it visible (${REASON_TEXT[decisive?.reason ?? 'no-source']}).${alertText}`, ref: 'detection-coverage', available: false };
  }
  return { kind: 'monitoring', text: `Logging for this step cannot be determined from the plan (${REASON_TEXT[decisive?.reason ?? 'unverified-mapping']}).${alertText}`, ref: 'detection-coverage', available: false };
}

export function mitigationsFor(ctx: RemediationContext, edges: readonly Edge[], estimate: FixEstimate): Mitigation[] {
  const out: Mitigation[] = [{ kind: 'hardening', text: estimate.fix, ref: estimate.rule, available: false }];
  const vulnerable = new Set<string>();
  for (const edge of edges) {
    for (const id of [edge.from, edge.to]) {
      for (const finding of ctx.nodeById.get(id)?.findings ?? []) if (VULNERABILITY.test(finding)) vulnerable.add(finding);
    }
  }
  for (const finding of [...vulnerable].sort(compareStrings)) {
    out.push({ kind: 'hardening', text: `Patch or replace the vulnerable component (finding ${finding}). This lowers the chance of exploitation but does not remove the route.`, ref: 'patching', available: false });
  }
  out.push(monitoringFor(ctx, edges));
  out.push({ kind: 'decoy', text: 'Place a decoy on this step so use of it raises an alarm (planned: decoy traps).', ref: 'honeytoken', available: false });
  return out;
}

export function residualStep(ctx: RemediationContext, input: ResidualInput): ResidualStep {
  return {
    key: input.key,
    kinds: [...new Set(input.edges.map((e) => e.kind))].sort(compareStrings),
    rule: input.estimate.rule,
    fix: input.estimate.fix,
    reason: input.estimate.reason,
    why: input.why,
    mitigations: mitigationsFor(ctx, input.edges, input.estimate),
  };
}
