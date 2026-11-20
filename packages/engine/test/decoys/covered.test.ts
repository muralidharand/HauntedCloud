import { describe, expect, it } from 'vitest';
import { proposeDecoys } from '../../src/decoys/propose';
import type { RawResource } from '../../src/parsers/types';
import { applyOps, collectOps } from '../../src/remediation';
import { contextFromRaw, loadHouse } from '../remediation/helpers';
import { DECOY_NODE, LAB_STEP, decoyRaws, labContext } from './helpers';

/** decoys.md, "Placement": a route that already has a recognised, recorded and wired decoy gets `already-covered`. */
const withDecoy = (extra: RawResource[]) => (raw: RawResource[]) => [...raw, ...extra];
/** The hand-written decoy, but its secret value is NOT from the random password data source: it fails the shape check. */
const impostor = (): RawResource[] =>
  decoyRaws().map((r) => (r.awsType === 'aws_secretsmanager_secret_version' ? { ...r, attributes: { secret_string: { redacted: true } } } : r));

describe('already-covered', () => {
  it('a recognised decoy readable by the holder, recorded and wired, covers the route: rejected, no ops, the text names holder and step', () => {
    const ctx = labContext(withDecoy(decoyRaws()));
    expect(ctx.scan.decoys.map((d) => d.node)).toEqual([DECOY_NODE]);
    const [s] = proposeDecoys(ctx, LAB_STEP);
    expect(s).toMatchObject({ status: 'rejected', reason: 'already-covered', holder: 'identity:aws_iam_role.task', decoyNode: DECOY_NODE });
    expect(s?.text).toBe('This route already has a decoy readable by aws_iam_role.task, alarm wired at step 4.');
    expect(s?.plan.proposals[0]?.ops).toEqual([]);
    expect(s?.plan.proposals[0]?.textPlan).toEqual([]);
  });

  it('a tagged resource that fails the shape check never covers a route', () => {
    const ctx = labContext(withDecoy(impostor()));
    expect(ctx.scan.decoys).toEqual([]);
    expect(ctx.scan.graph.nodes.find((n) => n.id === DECOY_NODE)?.decoy).not.toBe(true);
    const [suggested] = proposeDecoys(ctx, LAB_STEP);
    expect(suggested?.reason).not.toBe('already-covered');
    // Its name is taken by the impostor (a real secret for the scan), so a new name is needed; then the decoy is offered.
    expect(suggested?.reason).toBe('name-collision');
    const id = proposeDecoys(labContext(), LAB_STEP)[0]?.plan.proposals[0]?.id ?? '';
    const [renamed] = proposeDecoys(ctx, LAB_STEP, { [id]: { name: 'lab/prod/ops-backup' } });
    expect(renamed?.status).toBe('ready');
  });

  it('a decoy that is not wired or not recorded does not cover the route', () => {
    expect(proposeDecoys(labContext(withDecoy(decoyRaws({ target: false }))), LAB_STEP)[0]?.reason).not.toBe('already-covered');
    const blind = labContext((raw) => [...raw.filter((r) => r.awsType !== 'aws_cloudtrail'), ...decoyRaws()]);
    expect(proposeDecoys(blind, LAB_STEP)[0]?.reason).not.toBe('already-covered');
  });

  it('a second pass on the patched lab gives already-covered for the step', () => {
    const ctx = labContext();
    const [first] = proposeDecoys(ctx, LAB_STEP);
    expect(first?.status).toBe('ready');
    const loaded = loadHouse('possessed-lab');
    const patched = contextFromRaw(applyOps(ctx.raw, collectOps(first?.plan.proposals ?? [])), loaded, loaded.requiredAccess);
    const [second] = proposeDecoys(patched, LAB_STEP);
    expect(second).toMatchObject({ status: 'rejected', reason: 'already-covered' });
    expect(second?.text).toBe('This route already has a decoy readable by aws_iam_role.task, alarm wired at step 4.');
  });
});
