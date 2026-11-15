import { describe, expect, it } from 'vitest';
import { stepKey } from '../../src/index';
import { proposeFixes, validateFixes, type FixPlan, type ParameterValues, type RemediationContext } from '../../src/remediation';
import { answerKey, contextFromRaw, loadHouse } from './helpers';

/** Values for the parameters a proposal still needs (the ones the plan could not suggest). Documented, fake, and valid. */
function valuesFor(plan: FixPlan): ParameterValues {
  const out: Record<string, Record<string, string | string[]>> = {};
  for (const proposal of plan.proposals) {
    for (const p of proposal.parameters) {
      if (p.value !== undefined) continue;
      const value =
        p.name === 'cidr' ? (p.family === 6 ? '2001:db8::/48' : '203.0.113.0/24')
        : p.name === 'repo' ? 'example-org/example-repo'
        : p.name === 'branch' ? 'main'
        : p.name === 'resources' ? ['arn:aws:sqs:us-east-1:123456789012:unrelated-queue']
        : p.name === 'roleArns' ? ['arn:aws:iam::123456789012:role/unrelated-role']
        : undefined;
      if (value !== undefined) out[proposal.id] = { ...out[proposal.id], [p.name]: value };
    }
  }
  return out;
}

describe('every choke point of the answer keys that has a generator', () => {
  for (const house of ['manor', 'asylum', 'possessed-lab']) {
    const l = loadHouse(house);
    const ctx: RemediationContext = contextFromRaw(l.raw, l, l.requiredAccess, l.tf);
    const key = answerKey(house);
    const sequences = new Map(key.attackPaths.map((p) => [p.id, p.nodes.join('>')]));

    for (const choke of key.chokePoints) {
      const step = ctx.scan.chokePoints.edges.find((s) => s.from === choke.from && s.to === choke.to && s.kind === choke.kind);
      const label = `${house}: ${choke.from} > ${choke.to} [${choke.kind}]`;
      it(`${label}: the check closes the paths the key lists, or the step is residual`, () => {
        expect(step, label).toBeDefined();
        const first = proposeFixes(ctx, { kind: 'choke', key: stepKey(step!) });
        const plan = proposeFixes(ctx, { kind: 'choke', key: stepKey(step!) }, valuesFor(first));
        if (plan.residual.length > 0) {
          // a step with no generator is reported, never silently skipped
          expect(plan.proposals, label).toEqual([]);
          expect(plan.residual[0]?.mitigations.length, label).toBeGreaterThan(0);
          return;
        }
        expect(plan.proposals.every((p) => p.status === 'ready'), label).toBe(true);
        const v = validateFixes(ctx, plan).combined;
        expect(v.flags, `${label}: no single fix may open a route or break required access`).toEqual([]);
        expect(v.warnings, `${label}: no single fix may add an edge`).toEqual([]);
        expect(v.reachability.newlyReachable, label).toEqual([]);
        for (const id of choke.closesPaths) expect(v.listedPaths.removed, `${label}: ${id} is closed`).toContain(sequences.get(id));
      });
    }
  }

  it('perProposal gives one check per proposal and never approves the set on its own', () => {
    const l = loadHouse('manor');
    const ctx = contextFromRaw(l.raw, l, l.requiredAccess, l.tf);
    const keyOf = 'internet>compute:aws_instance.web>network';
    const first = proposeFixes(ctx, { kind: 'choke', key: keyOf });
    const plan = proposeFixes(ctx, { kind: 'choke', key: keyOf }, valuesFor(first));
    const result = validateFixes(ctx, plan, { perProposal: true });
    expect(Object.keys(result.perProposal ?? {}).sort()).toEqual(plan.proposals.map((p) => p.id).sort());
    // each rule alone leaves the other one open: the route stays, and the combined check closes it
    for (const v of Object.values(result.perProposal ?? {})) expect(v.reachability.jewelsAfter.length).toBe(1);
    expect(result.combined.reachability.jewelsAfter).toEqual([]);
  });
});
