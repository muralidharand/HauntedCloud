/**
 * Residual steps: the part of a selection no generator can close. A residual step is a risk that stays,
 * reported with the ways to reduce it (remediation.md, "Residual steps and mitigations"). It is never
 * hidden and never claimed closed. The monitoring and decoy mitigations are listed as planned: nothing
 * in the engine acts on them.
 *
 * No Node-only APIs.
 */
import type { FixEstimate } from '../analysis/fix-cost';
import type { Edge } from '../graph/model';
import { compareStrings } from '../graph/ids';
import type { RemediationContext } from './context';
import type { Mitigation, ResidualStep } from './types';

const VULNERABILITY = /^vuln:/;

export interface ResidualInput {
  key: string;
  edges: readonly Edge[];
  estimate: FixEstimate;
  why: ResidualStep['why'];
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
  out.push({ kind: 'monitoring', text: 'Monitor this step so an attacker using it is seen (planned: detection coverage).', ref: 'detection-coverage', available: false });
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
