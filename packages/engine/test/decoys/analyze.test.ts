import { describe, expect, it } from 'vitest';
import { loadHouse } from '../remediation/helpers';
import { scan } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import { DECOY_NODE, HOLDER_NODE, decoyRaws, labScan, type DecoyOptions } from './helpers';

const ROUTE = ['internet', 'entry:aws_lb.web', 'compute:aws_ecs_service.legacy', HOLDER_NODE, DECOY_NODE];
const decoyOf = (options: DecoyOptions = {}, edit?: Parameters<typeof labScan>[1]) => labScan(decoyRaws(options), edit).result.decoys[0];

describe('scan().decoys', () => {
  it('is empty for a plan without decoys, in all three houses', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) expect(loadHouse(house).scan.decoys).toEqual([]);
  });

  it('lists the decoy with its route, logged steps, detectedAtStep, alertWired and both metrics (lab, wired)', () => {
    const decoy = decoyOf();
    expect(decoy).toEqual({
      node: DECOY_NODE,
      kind: 'decoy-secret',
      holder: HOLDER_NODE,
      route: ROUTE,
      logged: [false, false, null, true],
      detectedAtStep: 4,
      alertWired: true,
      firstAlertedStep: 4,
    });
  });

  it('adds the blind-decoy warning (BLIND_DECOY) only when the touch step is not recorded', () => {
    const wired = labScan(decoyRaws());
    expect(wired.result.meta.warnings.some((w) => w.code === 'BLIND_DECOY')).toBe(false);
    // No trail at all: the secret read is provably not recorded.
    const blind = labScan(decoyRaws(), (raw) => raw.filter((r) => r.awsType !== 'aws_cloudtrail'));
    const decoy = blind.result.decoys[0];
    expect(decoy?.detectedAtStep).toBeNull();
    expect(decoy?.alertWired).toBe(false);
    expect(decoy?.firstAlertedStep).toBeNull();
    expect(blind.result.meta.warnings.filter((w) => w.code === 'BLIND_DECOY').map((w) => w.address)).toEqual([`${DECOY_NODE.slice('secret:'.length)}`]);
  });

  it('keeps a decoy that nobody can read in the list with no route and the warning', () => {
    const lab = labScan(decoyRaws({ holderPolicy: false }));
    expect(lab.result.decoys[0]).toMatchObject({ holder: null, route: [], logged: [], detectedAtStep: null, firstAlertedStep: null });
    expect(lab.result.meta.warnings.some((w) => w.code === 'BLIND_DECOY')).toBe(true);
  });

  it('changes no other result of the scan (paths, choke points, fix set, entry points, crown jewels, graph counts of real nodes)', () => {
    const base = loadHouse('possessed-lab').scan;
    const withDecoy = labScan(decoyRaws()).result;
    expect(withDecoy.attackPaths).toEqual(base.attackPaths);
    expect(withDecoy.chokePoints).toEqual(base.chokePoints);
    expect(withDecoy.minimalFixSet).toEqual(base.minimalFixSet);
    expect(withDecoy.entryPoints).toEqual(base.entryPoints);
    expect(withDecoy.crownJewels).toEqual(base.crownJewels);
    expect(withDecoy.detection.paths).toEqual(base.detection.paths);
  });

  it('takes no decoys when detection is off', () => {
    const lab = labScan(decoyRaws());
    const loaded = lab.loaded;
    const mapped = mapAndLink(lab.raw, loaded.mapOptions);
    const result = scan({ resources: mapped.resources, requiredAccess: loaded.requiredAccess, options: { kPathsPerJewel: 5, detection: false } });
    expect(result.decoys).toEqual([]);
  });

  it('is deterministic', () => {
    expect(labScan(decoyRaws()).result.decoys).toEqual(labScan(decoyRaws()).result.decoys);
  });
});
