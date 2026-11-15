import { describe, expect, it } from 'vitest';
import { ApprovalSchema, FixPlanSchema, ValidationSchema, approveFixes, proposeFixes, validateFixes } from '../../src/remediation';
import { contextFromRaw, loadHouse } from './helpers';

/** The plan, the check and the approval are plain data: they survive a JSON round trip and still match their schemas. */
describe('remediation results are plain data', () => {
  it.each(['manor', 'asylum', 'possessed-lab'])('%s: plan, validation and approval round trip through JSON', (house) => {
    const l = loadHouse(house);
    const ctx = contextFromRaw(l.raw, l, l.requiredAccess, l.tf);
    const plan = proposeFixes(ctx, { kind: 'fixSet' });
    expect(FixPlanSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
    const validation = validateFixes(ctx, plan).combined;
    expect(ValidationSchema.parse(JSON.parse(JSON.stringify(validation)))).toEqual(validation);
    const approval = approveFixes(plan, validation);
    expect(ApprovalSchema.parse(JSON.parse(JSON.stringify(approval)))).toEqual(approval);
  });

  it('the plan digest does not depend on the order of the raw resources', () => {
    const l = loadHouse('possessed-lab');
    const ctx = contextFromRaw(l.raw, l, l.requiredAccess, l.tf);
    const reversed = contextFromRaw([...l.raw].reverse(), l, l.requiredAccess, l.tf);
    expect(proposeFixes(reversed, { kind: 'fixSet' }).digest).toBe(proposeFixes(ctx, { kind: 'fixSet' }).digest);
  });
});
