import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { COMMENT_MARKER, COMMENT_MAX_CHARS, renderComment, renderMermaid, renderSarif, sarifItemFromChange, type ChangeReport } from '../../src/index';
import { makeChange, makeReport } from './helpers';

const name = fc.string({ maxLength: 120 });
const spec = fc.record({
  nodes: fc.tuple(name, name, name).map(([a, b, c]) => ['internet', `entry:${a}`, `compute:${b}`, `data:${c}`]),
  score: fc.integer({ min: 0, max: 100 }),
  conditional: fc.boolean(),
  lines: fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 3, maxLength: 3 }),
});
const changes = fc.array(spec, { maxLength: 60 }).map((a) => a.map((s, i) => makeChange(s, i)));
const reportArb = fc.tuple(changes, changes).map(([n, c]) => makeReport(n, c));
const fixesArb = fc.array(fc.record({ title: name, body: fc.string({ maxLength: 3000 }) }), { maxLength: 30 });

const shuffle = <T>(xs: T[], seed: number): T[] => {
  const out = [...xs];
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
};
const sortedReport = (r: ChangeReport): ChangeReport => r;
const RUNS = { numRuns: 60 };

describe('renderer properties', () => {
  it('the comment is within the size limit and starts with the marker', () => {
    fc.assert(
      fc.property(reportArb, fixesArb, fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }), (report, fixes, minRisk) => {
        const body = renderComment(report, { fixes, ...(minRisk === undefined ? {} : { minRisk }) });
        expect(body.length).toBeLessThanOrEqual(COMMENT_MAX_CHARS);
        expect(body.startsWith(`${COMMENT_MARKER}\n## Attack path check\n`)).toBe(true);
      }),
      RUNS,
    );
  });

  it('a body cut hard still keeps marker, heading and summary', () => {
    const big = Array.from({ length: 300 }, (_, i) => makeChange({ nodes: ['internet', `entry:${'e'.repeat(200)}${i}`, `compute:${'c'.repeat(200)}`, 'data:v'] }, i));
    const body = renderComment(makeReport(big, big), { fixes: [{ title: 't', body: 'x'.repeat(200000) }] });
    expect(body.length).toBeLessThanOrEqual(COMMENT_MAX_CHARS);
    expect(body.split('\n')[2]).toMatch(/^This change opens 300 new attack paths/);
  });

  it('renderers are deterministic and do not depend on the order of equal-risk input lists once sorted', () => {
    fc.assert(
      fc.property(reportArb, fc.integer(), (report, seed) => {
        const key = (p: { key: string; path: { risk: { score: number }; edgeKinds: string[] } }) => `${String(1000 - p.path.risk.score).padStart(4, '0')}|${p.key}|${p.path.edgeKinds.join(',')}`;
        const ordered = (xs: ChangeReport['newPaths']) => [...xs].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
        const a = sortedReport(makeReport(ordered(report.newPaths), ordered(report.closedPaths)));
        const b = makeReport(ordered(shuffle(report.newPaths, seed)), ordered(shuffle(report.closedPaths, seed + 1)));
        expect(renderComment(b, { version: '1' })).toBe(renderComment(a, { version: '1' }));
        expect(renderComment(a, { version: '1' })).toBe(renderComment(a, { version: '1' }));
        const items = (r: ChangeReport) => r.newPaths.map(sarifItemFromChange);
        expect(renderSarif(items(b), { version: '1' })).toBe(renderSarif(items(a), { version: '1' }));
        expect(renderMermaid(b.newPaths)).toEqual(renderMermaid(a.newPaths));
      }),
      RUNS,
    );
  });
});
