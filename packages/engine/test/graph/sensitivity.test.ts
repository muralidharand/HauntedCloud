import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CROWN_JEWEL_THRESHOLD,
  DEFAULT_SENSITIVITY,
  NODE_TYPES,
  SENSITIVE_TAG_WORDS,
  defaultSensitivity,
  hasSensitiveTag,
  hasProdTag,
  PROD_SENSITIVITY,
} from '../../src/index';

describe('sensitivity values', () => {
  it('match graph-model.md: words pii/customer/secret, 0.9 by rule, 0.7 crown jewel threshold', () => {
    expect([...SENSITIVE_TAG_WORDS]).toEqual(['pii', 'customer', 'secret']);
    expect(DEFAULT_SENSITIVITY).toBe(0.9);
    expect(CROWN_JEWEL_THRESHOLD).toBe(0.7);
    expect(DEFAULT_SENSITIVITY).toBeGreaterThanOrEqual(CROWN_JEWEL_THRESHOLD);
  });
});

describe('defaultSensitivity', () => {
  it('data nodes with a sensitive word in a tag value or a tag key get 0.9', () => {
    expect(defaultSensitivity('data', { data_classification: 'pii' })).toBe(0.9);
    expect(defaultSensitivity('data', { data_classification: 'secret' })).toBe(0.9);
    expect(defaultSensitivity('data', { owner: 'customer-team' })).toBe(0.9);
    expect(defaultSensitivity('data', { 'customer-data': 'yes' })).toBe(0.9);
    expect(defaultSensitivity('data', { pii: '' })).toBe(0.9);
  });

  it('matches case-insensitively and as a substring', () => {
    expect(defaultSensitivity('data', { Classification: 'PII' })).toBe(0.9);
    expect(defaultSensitivity('data', { x: 'Customers' })).toBe(0.9);
    expect(defaultSensitivity('data', { x: 'topSECRETstuff' })).toBe(0.9);
    expect(defaultSensitivity('data', { 'Customer-Records': 'a' })).toBe(0.9);
  });

  it('gives 0 for data nodes without a sensitive tag', () => {
    expect(defaultSensitivity('data', {})).toBe(0);
    expect(defaultSensitivity('data')).toBe(0);
    expect(defaultSensitivity('data', { team: 'platform', env: 'staging' })).toBe(0);
    expect(defaultSensitivity('data', { x: 'pi i' })).toBe(0);
  });

  it('every secret node gets 0.9, with or without tags', () => {
    expect(defaultSensitivity('secret', {})).toBe(0.9);
    expect(defaultSensitivity('secret', { environment: 'prod' })).toBe(0.9);
    expect(defaultSensitivity('secret')).toBe(0.9);
  });

  it('tags on any other node type never set sensitivity', () => {
    for (const type of NODE_TYPES.filter((t) => t !== 'data' && t !== 'secret')) {
      expect(defaultSensitivity(type, { data_classification: 'pii', owner: 'customer', k: 'secret' }), type).toBe(0);
    }
  });

  it('is always 0, 0.5 or 0.9, and depends only on the type and whether a tag is sensitive', () => {
    fc.assert(
      fc.property(fc.constantFrom(...NODE_TYPES), fc.dictionary(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), { maxKeys: 5 }), (type, tags) => {
        const value = defaultSensitivity(type, tags);
        expect([0, 0.5, 0.9]).toContain(value);
        const expected = type === 'secret' ? 0.9 : type === 'data' && hasSensitiveTag(tags) ? 0.9 : type === 'data' && hasProdTag(tags) ? 0.5 : 0;
        expect(value).toBe(expected);
      }),
      { numRuns: 100 },
    );
  });
});

describe('hasSensitiveTag', () => {
  it('looks at keys and values, ignores everything else', () => {
    expect(hasSensitiveTag({})).toBe(false);
    expect(hasSensitiveTag({ a: 'b' })).toBe(false);
    expect(hasSensitiveTag({ a: 'xPIIx' })).toBe(true);
    expect(hasSensitiveTag({ 'my-secret-key': 'x' })).toBe(true);
  });
});

describe('prod tag rule', () => {
  it('PROD_SENSITIVITY is 0.5, below the crown jewel threshold', () => {
    expect(PROD_SENSITIVITY).toBe(0.5);
    expect(PROD_SENSITIVITY).toBeLessThan(CROWN_JEWEL_THRESHOLD);
  });

  it('a prod or production token (key or value, any case) gives a data node 0.5', () => {
    expect(defaultSensitivity('data', { environment: 'prod' })).toBe(0.5);
    expect(defaultSensitivity('data', { environment: 'Production' })).toBe(0.5);
    expect(defaultSensitivity('data', { PROD: '' })).toBe(0.5);
    expect(defaultSensitivity('data', { env: 'prod-eu' })).toBe(0.5);
    expect(defaultSensitivity('data', { 'stage.prod': 'x' })).toBe(0.5);
  });

  it('matches whole tokens only: product, produce, reprod do not match', () => {
    expect(defaultSensitivity('data', { team: 'product-catalog' })).toBe(0);
    expect(defaultSensitivity('data', { x: 'produce' })).toBe(0);
    expect(defaultSensitivity('data', { x: 'nonprod' })).toBe(0);
  });

  it('combines with max: pii + prod = 0.9, and secret stays 0.9', () => {
    expect(defaultSensitivity('data', { data_classification: 'pii', environment: 'prod' })).toBe(0.9);
    expect(defaultSensitivity('secret', { environment: 'prod' })).toBe(0.9);
  });

  it('never applies to other node types', () => {
    expect(defaultSensitivity('compute', { environment: 'prod' })).toBe(0);
    expect(defaultSensitivity('identity', { environment: 'prod' })).toBe(0);
  });
});