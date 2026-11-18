import { describe, expect, it } from 'vitest';
import { cloudtrailManagement, type ManagementEvent } from '../../src/detection/cloudtrail';
import { trail } from './helpers';

const secretRead: ManagementEvent = { scope: 'regional', direction: 'read', region: 'us-east-1' };
const assume: ManagementEvent = { scope: 'sts', direction: 'either' };
const escalate: ManagementEvent = { scope: 'iam', direction: 'either' };

describe('cloudtrail-mgmt: regional services (secrets)', () => {
  it('no trail is false (no-source)', () => {
    expect(cloudtrailManagement([], secretRead)).toEqual({ logged: false, reason: 'no-source' });
  });
  it('a single-region trail in the same stated Region is true', () => {
    expect(cloudtrailManagement([trail()], secretRead)).toEqual({ logged: true, reason: 'covered' });
  });
  it('a single-region trail in another stated Region is false (scope-mismatch)', () => {
    expect(cloudtrailManagement([trail({ homeRegion: 'eu-west-1' })], secretRead)).toEqual({ logged: false, reason: 'scope-mismatch' });
  });
  it('a Region that is not stated on either side is null (region-unknown)', () => {
    expect(cloudtrailManagement([trail({ homeRegion: undefined })], secretRead).reason).toBe('region-unknown');
    expect(cloudtrailManagement([trail()], { scope: 'regional', direction: 'read' })).toEqual({ logged: null, reason: 'region-unknown' });
  });
  it('a multi-region trail covers any Region, even when none is stated', () => {
    expect(cloudtrailManagement([trail({ multiRegion: true, homeRegion: undefined })], { scope: 'regional', direction: 'read' }).logged).toBe(true);
  });
  it('a disabled trail is false (source-disabled); an Unknown enable_logging is null', () => {
    expect(cloudtrailManagement([trail({ enabled: false })], secretRead)).toEqual({ logged: false, reason: 'source-disabled' });
    expect(cloudtrailManagement([trail({ enabled: 'unknown' })], secretRead)).toEqual({ logged: null, reason: 'unknown-config' });
  });
  it('an organization trail is outside the plan: null (external-config); an enabled local trail still wins', () => {
    expect(cloudtrailManagement([trail({ organization: true })], secretRead)).toEqual({ logged: null, reason: 'external-config' });
    expect(cloudtrailManagement([trail({ organization: true }, 'a'), trail({}, 'b')], secretRead).logged).toBe(true);
  });
  it('management events excluded is false; Unknown or not evaluable is null', () => {
    expect(cloudtrailManagement([trail({ management: { included: false, readWrite: 'All', evaluable: true } })], secretRead).logged).toBe(false);
    expect(cloudtrailManagement([trail({ management: { included: 'unknown', readWrite: 'unknown', evaluable: true } })], secretRead).logged).toBeNull();
    expect(cloudtrailManagement([trail({ management: { included: true, readWrite: 'All', evaluable: false } })], secretRead).logged).toBeNull();
  });
  it('read and write direction: ReadOnly covers a read, not a write', () => {
    const readOnly = trail({ management: { included: true, readWrite: 'ReadOnly', evaluable: true } });
    expect(cloudtrailManagement([readOnly], secretRead).logged).toBe(true);
    expect(cloudtrailManagement([readOnly], { ...secretRead, direction: 'write' })).toEqual({ logged: false, reason: 'scope-mismatch' });
    const writeOnly = trail({ management: { included: true, readWrite: 'WriteOnly', evaluable: true } });
    expect(cloudtrailManagement([writeOnly], secretRead).logged).toBe(false);
  });
});

describe('cloudtrail-mgmt: IAM (escalate), a global service', () => {
  it('a single-region trail in us-east-1 with global service events on is true', () => {
    expect(cloudtrailManagement([trail()], escalate)).toEqual({ logged: true, reason: 'covered' });
  });
  it('the same without global service events is null, never false', () => {
    expect(cloudtrailManagement([trail({ globalServiceEvents: false })], escalate)).toEqual({ logged: null, reason: 'unknown-config' });
  });
  it('a single-region trail in another Region is null, never false', () => {
    expect(cloudtrailManagement([trail({ homeRegion: 'eu-west-1' })], escalate)).toEqual({ logged: null, reason: 'region-unknown' });
  });
  it('a single-region trail whose Region is not stated is null', () => {
    expect(cloudtrailManagement([trail({ homeRegion: undefined })], escalate)).toEqual({ logged: null, reason: 'region-unknown' });
  });
  it('a multi-region trail with global service events is true in any home Region', () => {
    expect(cloudtrailManagement([trail({ multiRegion: true, homeRegion: 'eu-west-1' })], escalate).logged).toBe(true);
    expect(cloudtrailManagement([trail({ multiRegion: true, globalServiceEvents: false })], escalate).logged).toBeNull();
  });
  it('a selector that is not All is null (the docs do not classify the event), never false', () => {
    expect(cloudtrailManagement([trail({ management: { included: true, readWrite: 'ReadOnly', evaluable: true } })], escalate).logged).toBeNull();
  });
  it('false only by the absence rules: no trail, disabled trail, management events excluded', () => {
    expect(cloudtrailManagement([], escalate).logged).toBe(false);
    expect(cloudtrailManagement([trail({ enabled: false })], escalate).logged).toBe(false);
    expect(cloudtrailManagement([trail({ management: { included: false, readWrite: 'All', evaluable: true } })], escalate).logged).toBe(false);
  });
});

describe('cloudtrail-mgmt: STS (assume), regional endpoints', () => {
  it('a single-region trail is null even in us-east-1 with global service events on: the endpoint is not named', () => {
    expect(cloudtrailManagement([trail()], assume)).toEqual({ logged: null, reason: 'region-unknown' });
  });
  it('a multi-region trail with global service events is true', () => {
    expect(cloudtrailManagement([trail({ multiRegion: true })], assume)).toEqual({ logged: true, reason: 'covered' });
  });
  it('a multi-region trail with global service events off is null; Unknown multi-region is null', () => {
    expect(cloudtrailManagement([trail({ multiRegion: true, globalServiceEvents: false })], assume).logged).toBeNull();
    expect(cloudtrailManagement([trail({ multiRegion: 'unknown' })], assume).logged).toBeNull();
  });
  it('a single-region trail next to a multi-region trail: the multi-region trail decides (any true)', () => {
    expect(cloudtrailManagement([trail({}, 'a'), trail({ multiRegion: true }, 'b')], assume).logged).toBe(true);
  });
  it('false only by the absence rules', () => {
    expect(cloudtrailManagement([], assume).logged).toBe(false);
    expect(cloudtrailManagement([trail({ enabled: false })], assume).logged).toBe(false);
    expect(cloudtrailManagement([trail({ management: { included: false, readWrite: 'All', evaluable: true } })], assume).logged).toBe(false);
  });
});
