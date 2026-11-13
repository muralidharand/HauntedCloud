import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_PORT_RAISE,
  ALL_PORTS_RAISE,
  AnalyzedScanResultSchema,
  AttackPathSchema,
  CONDITIONAL_FACTOR,
  CONDITIONAL_PENALTY,
  MAX_STEP_WEIGHT,
  ScanInputSchema,
  VULN_RAISE,
  listCrownJewels,
  scan,
  terraformPlanSource,
} from '../../src/index';

describe('scoring constants match risk-scoring.md', () => {
  it('has the documented values', () => {
    expect(CONDITIONAL_PENALTY).toBe(1);
    expect(CONDITIONAL_FACTOR).toBe(0.8);
    expect(VULN_RAISE).toBe(0.5);
    expect(ADMIN_PORT_RAISE).toBe(0.3);
    expect(ALL_PORTS_RAISE).toBe(0.4);
    expect(MAX_STEP_WEIGHT).toBe(10);
  });
  it('all-ports raise is at least the admin-port raise, and every raise is in (0, 1)', () => {
    expect(ALL_PORTS_RAISE).toBeGreaterThanOrEqual(ADMIN_PORT_RAISE);
    for (const r of [VULN_RAISE, ADMIN_PORT_RAISE, ALL_PORTS_RAISE]) {
      expect(r).toBeGreaterThan(0);
      expect(r).toBeLessThan(1);
    }
  });
});

describe('scan options', () => {
  it('kPathsPerJewel defaults to 5', () => {
    expect(ScanInputSchema.parse({ resources: [] }).options.kPathsPerJewel).toBe(5);
    expect(ScanInputSchema.parse({ resources: [], options: {} }).options.kPathsPerJewel).toBe(5);
    expect(ScanInputSchema.parse({ resources: [], options: { kPathsPerJewel: 2 } }).options.kPathsPerJewel).toBe(2);
  });
});

describe('analysis result schemas', () => {
  it('AnalyzedScanResultSchema accepts a scan result and defaults the analysis fields to []', () => {
    const parsed = AnalyzedScanResultSchema.parse(scan({ resources: [] }));
    expect(parsed.entryPoints).toEqual([]);
    expect(parsed.crownJewels).toEqual([]);
    expect(parsed.attackPaths).toEqual([]);
  });
  it('AttackPathSchema rejects bad ids and out-of-range scores', () => {
    const evidence = { file: 'f', line: 0, statement: 's' };
    const edge = { kind: 'read', technique: 'T1530', weight: 1, confidence: 'certain', evidence, logged: null };
    const path = {
      id: 'P1', jewel: 'data:a.b', entryPoint: 'compute:a.c', nodes: ['internet', 'data:a.b'], edgeKinds: ['read'],
      steps: [{ from: 'internet', to: 'data:a.b', ...edge, edges: [edge] }],
      totalWeight: 1, rankWeight: 1, confidence: 'certain',
      risk: { exposure: 1, exploitability: 1, impact: 0.9, score: 90 },
    };
    expect(AttackPathSchema.safeParse(path).success).toBe(true);
    expect(AttackPathSchema.safeParse({ ...path, id: 'P0' }).success).toBe(false);
    expect(AttackPathSchema.safeParse({ ...path, risk: { ...path.risk, score: 101 } }).success).toBe(false);
    expect(AttackPathSchema.safeParse({ ...path, risk: { ...path.risk, score: 90.5 } }).success).toBe(false);
  });
});

describe('haunted houses: crown jewels equal the answer keys', () => {
  const dir = fileURLToPath(new URL('../../../../fixtures/haunted-houses/', import.meta.url));
  const houses = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it('finds the three houses', () => {
    expect(houses.sort()).toEqual(['asylum', 'manor', 'possessed-lab']);
  });
  for (const house of houses) {
    it(`${house}: listCrownJewels(scan(plan.json)) equals expected.json crownJewels`, () => {
      const expected = JSON.parse(readFileSync(`${dir}${house}/expected.json`, 'utf8')) as { crownJewels: string[] };
      const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(`${dir}${house}/plan.json`, 'utf8') }] });
      const result = scan({ resources: loaded.resources });
      expect(listCrownJewels(result.graph, result.crownJewelPins)).toEqual(expected.crownJewels);
    });
  }
});
