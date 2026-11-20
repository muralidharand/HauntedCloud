import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diffScans, loadPlanScan } from '../../src/index';
import { buildPrFixes, prFixSections } from '../../src/remediation';
import { buildDemoFiles } from '../../../../scripts/lib/demo-pr.mjs';

const root = (rel: string): string => fileURLToPath(new URL(`../../../../${rel}`, import.meta.url));
const read = (rel: string): string => readFileSync(root(rel), 'utf8');

function demo() {
  const base = loadPlanScan({ label: 'base', plan: read('fixtures/haunted-houses/asylum/plan.json') });
  const files = buildDemoFiles(read); // the demo head, built as scripts/demo-pr.mjs builds it (--handwritten)
  const head = loadPlanScan({ label: 'head', plan: files.plan, sourceFiles: [{ name: 'main.tf', text: files.tf }] });
  if (!base.ok || !head.ok) throw new Error('cannot load the demo');
  return { report: diffScans(base.scan, head.scan), head };
}

describe('buildPrFixes', () => {
  it('offers a fix on a step the change added first, then the existing-risk fix without repeating it', () => {
    const { report, head } = demo();
    const fixes = buildPrFixes(head.remediation, report, head.scan.minimalFixSet.steps);
    expect(fixes.mode).toBe('change');
    const primary = `${fixes.primary?.diff ?? ''}${fixes.primary?.snippets ?? ''}`;
    expect(primary).toContain('authorization_type');
    expect(primary).toContain('AWS_IAM');
    const secondary = `${fixes.secondary?.diff ?? ''}${fixes.secondary?.snippets ?? ''}`;
    expect(secondary).toContain('iam:PassRole');
    expect(secondary).not.toContain('authorization_type');
    expect(prFixSections(fixes).map((s) => s.title.replace(/ \((diff|snippets)\)$/, ''))).toEqual([
      "Fix this PR's change",
      'Existing risk on this route',
    ]);
  });

  it('shows only the minimal fix set when no step the change added closes all new paths', () => {
    const { report, head } = demo();
    const noNewSteps = { newPaths: report.newPaths.map((c) => ({ ...c, newSteps: [] })) };
    const fixes = buildPrFixes(head.remediation, noNewSteps, head.scan.minimalFixSet.steps);
    expect(fixes.mode).toBe('minimal');
    expect(fixes.secondary).toBeNull();
    expect(`${fixes.primary?.diff ?? ''}${fixes.primary?.snippets ?? ''}`).toContain('iam:PassRole');
    expect(prFixSections(fixes).every((s) => s.title.startsWith('Fix for the new paths'))).toBe(true);
  });

  it('proposes nothing when there are no new paths', () => {
    const { head } = demo();
    expect(buildPrFixes(head.remediation, { newPaths: [] }, head.scan.minimalFixSet.steps).mode).toBe('none');
  });
});
