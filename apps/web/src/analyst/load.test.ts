import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, scan, terraformPlanSource } from '@hauntedcloud/engine';
import { HOUSES } from './houses';
import { loadPlan } from './load';
import { readUpload } from './read-upload';
import { displayText } from './text';

const housePath = (id: string, file: string): string =>
  fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${id}/${file}`, import.meta.url));

describe('loadPlan on the haunted houses', () => {
  for (const house of HOUSES) {
    it(`${house.id}: counts equal the engine and the answer key`, () => {
      const outcome = loadPlan(house.id, house.plan);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      const { session } = outcome;

      const resources = terraformPlanSource.load({ files: [{ name: house.id, content: house.plan }] }).resources;
      const direct = scan({ resources });
      expect(session.result.meta.nodeCount).toBe(direct.meta.nodeCount);
      expect(session.result.meta.edgeCount).toBe(direct.meta.edgeCount);
      expect(session.result.graph.nodes.length).toBe(direct.graph.nodes.length);

      const key = JSON.parse(readFileSync(housePath(house.id, 'expected.json'), 'utf8')) as {
        entryPoints: { node: string }[];
        crownJewels: string[];
      };
      expect([...session.entryPoints].sort()).toEqual(key.entryPoints.map((e) => e.node).sort());
      expect([...session.crownJewels].sort()).toEqual([...key.crownJewels].sort());
      expect(session.hops.get('internet')).toBe(0);
    });
  }

  it('accepts JSON text as well as a parsed object', () => {
    const text = readFileSync(housePath('manor', 'plan.json'), 'utf8');
    const fromText = loadPlan('manor', text);
    const fromObject = loadPlan('manor', JSON.parse(text) as object);
    expect(fromText.ok && fromObject.ok).toBe(true);
    if (fromText.ok && fromObject.ok) expect(fromText.session.result.meta).toEqual(fromObject.session.result.meta);
  });
});

describe('loadPlan on bad input', () => {
  const bad: Array<[string, string | object]> = [
    ['empty string', ''],
    ['invalid JSON', '{not json'],
    ['JSON null', 'null'],
    ['JSON array', '[1,2,3]'],
    ['object that is not a plan', { hello: 'world' }],
    ['string number', '42'],
  ];
  for (const [name, content] of bad) {
    it(`${name} gives a failure with an error diagnostic, not a throw`, () => {
      const outcome = loadPlan('bad.json', content);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.diagnostics.length).toBeGreaterThan(0);
        expect(outcome.diagnostics.some((d) => d.severity === 'error')).toBe(true);
      }
    });
  }

  it('never throws for arbitrary strings or JSON values', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.jsonValue().filter((v) => typeof v === 'object' && v !== null)), (input) => {
        expect(() => loadPlan('fuzz.json', input as string | object)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });

  it('keeps a plan with an unsupported type as a session with a warning', () => {
    const plan = JSON.parse(readFileSync(housePath('manor', 'plan.json'), 'utf8')) as {
      planned_values: { root_module: { resources: unknown[] } };
    };
    plan.planned_values.root_module.resources.push({ address: 'aws_unknown_thing.x', mode: 'managed', type: 'aws_unknown_thing', name: 'x', values: {}, sensitive_values: {} });
    const outcome = loadPlan('with-unknown.json', plan);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.session.diagnostics.some((d) => d.severity === 'warning')).toBe(true);
      expect(outcome.session.skipped.unsupported['aws_unknown_thing']).toBe(1);
    }
  });
});

describe('redaction', () => {
  it('never puts a sensitive plan value into a diagnostic or the session', () => {
    const secrets = ['EXAMPLE-NOT-A-REAL-PASSWORD', 'EXAMPLE-PARTNER-KEY-NOT-REAL'];
    for (const id of ['asylum', 'possessed-lab']) {
      const outcome = loadPlan(id, readFileSync(housePath(id, 'plan.json'), 'utf8'));
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) continue;
      const dump = JSON.stringify({
        d: outcome.session.diagnostics,
        r: outcome.session.result,
        s: outcome.session.skipped,
      });
      for (const secret of secrets) expect(dump).not.toContain(secret);
    }
  });

  it('displayText shows redacted-shaped values as [redacted] and never renders objects', () => {
    expect(displayText({ redacted: true })).toBe('[redacted]');
    expect(displayText({ a: 1 })).toBe('');
    expect(displayText(null)).toBe('');
    expect(displayText('plain')).toBe('plain');
  });
});

describe('readUpload', () => {
  it('refuses a file over MAX_FILE_BYTES before reading it', async () => {
    let read = false;
    const file = {
      name: 'huge.json',
      size: MAX_FILE_BYTES + 1,
      text: async () => {
        read = true;
        return '';
      },
    };
    const outcome = await readUpload(file);
    expect(outcome.ok).toBe(false);
    expect(read).toBe(false);
    if (!outcome.ok) expect(outcome.diagnostics[0]?.message).toContain('20 MB');
  });

  it('reads a small file and reports a read failure as a diagnostic', async () => {
    expect(await readUpload({ name: 'a.json', size: 2, text: async () => '{}' })).toEqual({ ok: true, text: '{}' });
    const failed = await readUpload({
      name: 'a.json',
      size: 2,
      text: async () => {
        throw new Error('boom');
      },
    });
    expect(failed.ok).toBe(false);
  });
});

describe('static rules for apps/web/src', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const sources: Array<{ file: string; text: string }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSyncSafe(dir)) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        // Comments may mention the banned names; only code counts.
        const code = readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        sources.push({ file: full, text: code });
      }
    }
  };
  walk(root);

  it('finds source files to check', () => {
    expect(sources.length).toBeGreaterThan(3);
  });
  it('imports the engine only through its public entry', () => {
    for (const { file, text } of sources) expect(text, file).not.toMatch(/@hauntedcloud\/engine\//);
  });
  it('uses no Node-only modules', () => {
    for (const { file, text } of sources) expect(text, file).not.toMatch(/from ['"](node:|fs['"]|path['"]|child_process)/);
  });
  it('does not inject HTML or store anything', () => {
    for (const { file, text } of sources.filter((s) => !/game[\\/]ui[\\/]storage\.ts$/.test(s.file))) {
      expect(text, file).not.toMatch(/dangerouslySetInnerHTML|localStorage|sessionStorage|indexedDB|document\.cookie/);
    }
  });
});

import { readdirSync, type Dirent } from 'node:fs';
function readdirSyncSafe(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true });
}
