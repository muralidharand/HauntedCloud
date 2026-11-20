/** docs/PR_BOT.md and the demo workflow stay in step with action.yml. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { REPO } from './helpers';

const read = (...parts: string[]): string => readFileSync(join(REPO, ...parts), 'utf8').replace(/\r\n/g, '\n');
const actionYml = load(read('apps', 'action', 'action.yml')) as { inputs: Record<string, unknown>; outputs: Record<string, unknown> };
const INPUTS = Object.keys(actionYml.inputs);

interface Step {
  uses?: string;
  id?: string;
  with?: Record<string, unknown>;
}
const isOurAction = (uses: string | undefined): boolean => uses !== undefined && /(^|\/)apps\/action(@.*)?$/.test(uses);

function stepsOf(doc: unknown): Step[] {
  const top = (doc as { steps?: Step[] }).steps;
  if (Array.isArray(top)) return top; // a snippet that shows only the steps
  const jobs = (doc as { jobs?: Record<string, { steps?: Step[] }> }).jobs ?? {};
  return Object.values(jobs).flatMap((job) => job.steps ?? []);
}

function yamlBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1] as string);
}

describe('docs/PR_BOT.md', () => {
  const blocks = yamlBlocks(read('docs', 'PR_BOT.md'));

  it('has YAML examples and every one parses', () => {
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const block of blocks) expect(() => load(block)).not.toThrow();
  });

  it('uses only inputs that action.yml declares, and sets the required ones', () => {
    const required = Object.entries(actionYml.inputs).filter(([, v]) => (v as { required?: boolean }).required === true).map(([k]) => k);
    let seen = 0;
    for (const block of blocks) {
      for (const step of stepsOf(load(block))) {
        if (!isOurAction(step.uses)) continue;
        seen++;
        const keys = Object.keys(step.with ?? {});
        for (const key of keys) expect(INPUTS, `unknown input "${key}"`).toContain(key);
        for (const key of required) expect(keys, `missing required input "${key}"`).toContain(key);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3);
  });

  it('documents every input and output of action.yml', () => {
    const text = read('docs', 'PR_BOT.md');
    for (const name of [...INPUTS, ...Object.keys(actionYml.outputs)]) expect(text, name).toContain(`\`${name}\``);
  });

  it('never recommends pull_request_target and asks for minimal permissions', () => {
    for (const block of blocks) {
      const doc = load(block) as { on?: unknown; permissions?: Record<string, string> };
      expect(JSON.stringify(doc.on ?? '')).not.toContain('pull_request_target');
    }
    expect(blocks.join('\n')).toContain('pull-requests: write');
  });
});

describe('.github/workflows/haunted-pr.yml', () => {
  const text = read('.github', 'workflows', 'haunted-pr.yml');
  const doc = load(text) as { on: Record<string, unknown>; permissions: Record<string, string> };

  it('runs on pull_request only, with contents: read and pull-requests: write', () => {
    expect(Object.keys(doc.on)).toEqual(['pull_request']);
    expect(doc.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    expect(text).not.toMatch(/^\s*pull_request_target:/m);
  });

  it('never applies, and uses the action from the base checkout with the demo settings', () => {
    expect(text).not.toMatch(/terraform apply/);
    const step = stepsOf(doc).find((s) => isOurAction(s.uses));
    expect(step?.uses).toBe('./base/apps/action');
    expect(step?.with).toMatchObject({ 'fail-on': 'new-path', comment: 'sticky' });
    for (const key of Object.keys(step?.with ?? {})) expect(INPUTS).toContain(key);
  });

  it('triggers on fixtures and demo .tf files and keeps checkout credentials out of the workspace', () => {
    expect(JSON.stringify(doc.on)).toContain('fixtures/haunted-houses/**/*.tf');
    expect(JSON.stringify(doc.on)).toContain('demo/**/*.tf');
    const checkouts = stepsOf(doc).filter((s) => s.uses?.startsWith('actions/checkout'));
    expect(checkouts).toHaveLength(2);
    for (const c of checkouts) expect(c.with?.['persist-credentials']).toBe(false);
  });
});
