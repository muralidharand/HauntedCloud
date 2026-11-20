import { describe, expect, it } from 'vitest';
import { scan } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import type { RawResource } from '../../src/parsers/types';
import { proposeDecoys } from '../../src/decoys/propose';
import { contextFromRaw, loadHouse } from '../remediation/helpers';
import { LAB_STEP, decoyRaws } from './helpers';

/**
 * A 500-resource plan (the Possessed Lab plus filler buckets) scans inside the 3 second budget with and without a decoy,
 * and five stage 1 suggestions for a residual step fit in the same budget together with the scan.
 */
const BUDGET_MS = 3000;

function raws(withDecoy: boolean): RawResource[] {
  const loaded = loadHouse('possessed-lab');
  const filler: RawResource[] = [];
  for (let i = 0; filler.length + loaded.raw.length < 500; i++) {
    filler.push({
      address: `aws_s3_bucket.filler_${i}`,
      awsType: 'aws_s3_bucket',
      attributes: { bucket: `filler-${i}` },
      refs: {},
      source: { file: 'perf.tf', line: 0 },
      providerRegion: 'us-east-1',
    });
  }
  return [...loaded.raw.map((r) => structuredClone(r)), ...filler, ...(withDecoy ? decoyRaws() : [])];
}

describe('decoys: performance on 500 resources', () => {
  for (const withDecoy of [false, true]) {
    it(`scans inside the budget ${withDecoy ? 'with' : 'without'} a decoy`, () => {
      const loaded = loadHouse('possessed-lab');
      const input = raws(withDecoy);
      expect(input.length).toBeGreaterThanOrEqual(500);
      const started = performance.now();
      const mapped = mapAndLink(input, loaded.mapOptions);
      const result = scan({ resources: mapped.resources, requiredAccess: loaded.requiredAccess });
      const ms = performance.now() - started;
      expect(result.decoys.length).toBe(withDecoy ? 1 : 0);
      expect(ms).toBeLessThan(BUDGET_MS);
    });
  }

  it('five stage 1 suggestions for the residual step fit in the budget together with the scan', () => {
    const loaded = loadHouse('possessed-lab');
    const input = raws(false);
    const started = performance.now();
    const mapped = mapAndLink(input, loaded.mapOptions);
    scan({ resources: mapped.resources, requiredAccess: loaded.requiredAccess });
    const ctx = contextFromRaw(input, loaded, loaded.requiredAccess, loaded.tf);
    let ready = 0;
    for (let i = 0; i < 5; i++) ready += proposeDecoys(ctx, LAB_STEP).filter((s) => s.status === 'ready').length;
    const ms = performance.now() - started;
    expect(ready).toBe(5);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});
