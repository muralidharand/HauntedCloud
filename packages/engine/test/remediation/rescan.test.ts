import { describe, expect, it } from 'vitest';
import { edgeKey, hopDistances } from '../../src/index';
import { buildRemediationContext, proposeFixes, rescanFixed, validateFixes, type RemediationContext } from '../../src/remediation';
import { loadHouse, type LoadedHouse } from './helpers';

/** rescanFixed shares its code with validateFixes: the Validation's "after" numbers must equal what the rescan returns. */
function contextOf(loaded: LoadedHouse): RemediationContext {
  return buildRemediationContext({ raw: loaded.raw, edgeSources: loaded.edgeSources, findingSources: loaded.findingSources, mapOptions: loaded.mapOptions, scan: loaded.scan, sourceFiles: [loaded.tf] });
}

describe('rescanFixed', () => {
  it.each(['manor', 'asylum'])('%s: equals the Validation after numbers', (house) => {
    const ctx = contextOf(loadHouse(house));
    const plan = proposeFixes(ctx, { kind: 'fixSet' });
    const validation = validateFixes(ctx, plan).combined;
    const out = rescanFixed(ctx, plan);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.planDigest).toBe(plan.digest);
    const before = new Set(ctx.scan.graph.edges.map(edgeKey));
    const after = new Set(out.result.graph.edges.map(edgeKey));
    expect([...before].filter((k) => !after.has(k)).sort()).toEqual([...validation.edges.removed].sort());
    expect([...after].filter((k) => !before.has(k)).sort()).toEqual([...validation.edges.added].sort());
    expect(out.result.attackPaths.map((p) => p.id)).toEqual(validation.listedPaths.after);
    expect(out.result.attackPaths.length).toBe(0);
    expect(hopDistances(out.result.graph).size).toBe(validation.reachability.reachableAfter + 1);
  });

  it('returns ok:false, without throwing, for a plan with unresolved parameters', () => {
    const ctx = contextOf(loadHouse('possessed-lab'));
    const plan = proposeFixes(ctx, { kind: 'fixSet' });
    const needs = plan.proposals.some((p) => p.status === 'needs-parameters');
    const out = rescanFixed(ctx, plan);
    if (needs) expect(out.ok).toBe(false);
    else expect(out.ok).toBe(true);
    expect(() => rescanFixed(ctx, { ...plan, conflicts: [{ message: 'x' } as never] })).not.toThrow();
    expect(rescanFixed(ctx, { ...plan, conflicts: [{ message: 'x' } as never] }).ok).toBe(false);
  });
});
