import { describe, expect, it } from 'vitest';
import { cloudtrailData, cloudtrailDataAbsence, type DataEvent } from '../../src/detection/cloudtrail';
import type { DataSelector } from '../../src/detection/facts-types';
import { selector, trail } from './helpers';

const s3Read: DataEvent = { type: 'S3', name: 'customers', direction: 'read', region: 'us-east-1' };
const BUCKET = 'arn:aws:s3:::customers';

describe('cloudtrail-data: S3', () => {
  it('a trail without data selectors is false (no-source); no trail too', () => {
    expect(cloudtrailData([trail()], s3Read)).toEqual({ logged: false, reason: 'no-source' });
    expect(cloudtrailData([], s3Read)).toEqual({ logged: false, reason: 'no-source' });
  });
  it('all buckets and the bucket itself cover the read; the bucket with a trailing slash too', () => {
    const scopes: DataSelector['scope'][] = ['all', { prefixes: [BUCKET] }, { prefixes: [`${BUCKET}/`] }];
    for (const scope of scopes) {
      expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope })] })], s3Read), JSON.stringify(scope)).toEqual({ logged: true, reason: 'covered' });
    }
  });
  it('another bucket is false (scope-mismatch); a bucket that only shares the name prefix is another bucket', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: { prefixes: ['arn:aws:s3:::other/'] } })] })], s3Read)).toEqual({ logged: false, reason: 'scope-mismatch' });
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: { prefixes: ['arn:aws:s3:::customers-archive/'] } })] })], s3Read).logged).toBe(false);
  });
  it('an object prefix covers only part of the bucket: null', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: { prefixes: [`${BUCKET}/exports/`] } })] })], s3Read)).toEqual({ logged: null, reason: 'unknown-config' });
  });
  it('read and write: ReadOnly covers a read and not a write; WriteOnly the reverse', () => {
    const readOnly = trail({ dataSelectors: [selector({ type: 'S3', readWrite: 'ReadOnly' })] });
    expect(cloudtrailData([readOnly], s3Read).logged).toBe(true);
    expect(cloudtrailData([readOnly], { ...s3Read, direction: 'write' })).toEqual({ logged: false, reason: 'scope-mismatch' });
    const writeOnly = trail({ dataSelectors: [selector({ type: 'S3', readWrite: 'WriteOnly' })] });
    expect(cloudtrailData([writeOnly], s3Read).logged).toBe(false);
  });
  it('one selector for the right scope and direction is enough among several', () => {
    const t = trail({ dataSelectors: [selector({ type: 'S3', scope: { prefixes: ['arn:aws:s3:::other/'] } }), selector({ type: 'S3', readWrite: 'ReadOnly' })] });
    expect(cloudtrailData([t], s3Read).logged).toBe(true);
  });
  it('a selector of another type does not count (no-source)', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda' })] })], s3Read)).toEqual({ logged: false, reason: 'no-source' });
  });
  it('a selector the engine cannot evaluate, an Unknown scope or an Unknown selector list is null', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', evaluable: false })] })], s3Read).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: 'unknown' })] })], s3Read).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: 'unknown' })], s3Read).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', readWrite: 'unknown' })] })], s3Read).logged).toBeNull();
  });
  it('a bucket whose name is not stated cannot be compared with a prefix selector: null; an all-buckets selector still covers it', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: { prefixes: [BUCKET] } })] })], { ...s3Read, name: undefined }).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3' })] })], { ...s3Read, name: undefined }).logged).toBe(true);
  });
  it('multi-region: a trail in another Region covers the bucket; single-region needs equal stated Regions', () => {
    const sel = [selector({ type: 'S3' })];
    expect(cloudtrailData([trail({ multiRegion: true, homeRegion: 'eu-west-1', dataSelectors: sel })], s3Read).logged).toBe(true);
    expect(cloudtrailData([trail({ homeRegion: 'eu-west-1', dataSelectors: sel })], s3Read)).toEqual({ logged: false, reason: 'scope-mismatch' });
    expect(cloudtrailData([trail({ dataSelectors: sel })], { ...s3Read, region: undefined })).toEqual({ logged: null, reason: 'region-unknown' });
    expect(cloudtrailData([trail({ homeRegion: undefined, dataSelectors: sel })], s3Read).logged).toBeNull();
  });
  it('a disabled trail is false and an organization trail is null; the plan trail still decides', () => {
    const sel = [selector({ type: 'S3' })];
    expect(cloudtrailData([trail({ enabled: false, dataSelectors: sel })], s3Read)).toEqual({ logged: false, reason: 'source-disabled' });
    expect(cloudtrailData([trail({ organization: true, dataSelectors: sel })], s3Read)).toEqual({ logged: null, reason: 'external-config' });
    expect(cloudtrailData([trail({ enabled: false, dataSelectors: sel }, 'a'), trail({ dataSelectors: sel }, 'b')], s3Read).logged).toBe(true);
  });
});

describe('cloudtrail-data: Lambda and DynamoDB', () => {
  const FN = 'arn:aws:lambda:us-east-1:123456789012:function:fn';
  const invoke: DataEvent = { type: 'Lambda', name: 'fn', direction: 'either', region: 'us-east-1' };
  it('Lambda: all functions or the function ARN with All is true; another function is false', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda' })] })], invoke).logged).toBe(true);
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda', scope: { prefixes: [FN] } })] })], invoke).logged).toBe(true);
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda', scope: { prefixes: [FN.replace(':fn', ':other')] } })] })], invoke).logged).toBe(false);
  });
  it('Lambda: a function ARN with a qualifier is partial (null); a selector that is not All is null', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda', scope: { prefixes: [`${FN}:live`] } })] })], invoke).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda', readWrite: 'ReadOnly' })] })], invoke).logged).toBeNull();
  });
  it('Lambda: a function ARN of another Region does not match', () => {
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'Lambda', scope: { prefixes: [FN.replace('us-east-1', 'eu-west-1')] } })] })], invoke).logged).toBe(false);
  });
  it('DynamoDB: table ARN, all tables, another table, index path', () => {
    const TABLE = 'arn:aws:dynamodb:us-east-1:123456789012:table/orders';
    const ev: DataEvent = { type: 'DynamoDB', name: 'orders', direction: 'read', region: 'us-east-1' };
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'DynamoDB', scope: { prefixes: [TABLE] } })] })], ev).logged).toBe(true);
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'DynamoDB' })] })], ev).logged).toBe(true);
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'DynamoDB', scope: { prefixes: [TABLE.replace('orders', 'users')] } })] })], ev).logged).toBe(false);
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'DynamoDB', scope: { prefixes: [`${TABLE}/index/x`] } })] })], ev).logged).toBeNull();
    expect(cloudtrailData([trail()], ev)).toEqual({ logged: false, reason: 'no-source' });
  });
});

describe('cloudtrail-data: rows that prove false only (Lambda function URL, Bedrock agent)', () => {
  it('false when no enabled trail has a selector of the type', () => {
    expect(cloudtrailDataAbsence([trail()], 'Lambda')).toEqual({ logged: false, reason: 'no-source' });
    expect(cloudtrailDataAbsence([], 'BedrockAgentAlias').logged).toBe(false);
    expect(cloudtrailDataAbsence([trail({ dataSelectors: [selector({ type: 'S3' })] })], 'Lambda').logged).toBe(false);
  });
  it('null once a selector exists (the docs do not say it covers the event), never true', () => {
    expect(cloudtrailDataAbsence([trail({ dataSelectors: [selector({ type: 'Lambda' })] })], 'Lambda')).toEqual({ logged: null, reason: 'unverified-mapping' });
    expect(cloudtrailDataAbsence([trail({ dataSelectors: [selector({ type: 'BedrockAgentAlias' })] })], 'BedrockAgentAlias').logged).toBeNull();
  });
  it('a disabled trail with a selector is false; an Unknown selector list is null', () => {
    expect(cloudtrailDataAbsence([trail({ enabled: false, dataSelectors: [selector({ type: 'Lambda' })] })], 'Lambda').logged).toBe(false);
    expect(cloudtrailDataAbsence([trail({ dataSelectors: 'unknown' })], 'Lambda').logged).toBeNull();
  });
  it('a Bedrock agent alias selector with an ARN list cannot be compared: null through cloudtrailData', () => {
    const ev: DataEvent = { type: 'BedrockAgentAlias', name: 'agent', direction: 'either', region: 'us-east-1' };
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'BedrockAgentAlias', scope: { prefixes: ['arn:aws:bedrock:us-east-1:123456789012:agent-alias/A/B'] } })] })], ev).logged).toBeNull();
  });
});
