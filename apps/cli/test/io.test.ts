import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/exit-codes';
import { readPlan, readTfDir } from '../src/io';

describe('io', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haunted-io-'));
  writeFileSync(join(dir, 'plan.json'), '{}');
  mkdirSync(join(dir, 'tf', '.terraform'), { recursive: true });
  mkdirSync(join(dir, 'tf', 'sub'));
  writeFileSync(join(dir, 'tf', 'b.tf'), 'b');
  writeFileSync(join(dir, 'tf', 'a.tf'), 'a');
  writeFileSync(join(dir, 'tf', 'notes.txt'), 'x');
  writeFileSync(join(dir, 'tf', '.terraform', 'skip.tf'), 'x');
  writeFileSync(join(dir, 'tf', 'sub', 'c.tf'), 'c');

  it('reads a plan with a relative name', () => {
    expect(readPlan('plan.json', dir)).toEqual({ name: 'plan.json', text: '{}' });
  });
  it('reports a missing plan as a usage error without an absolute path', () => {
    expect(() => readPlan('missing.json', dir)).toThrow(UsageError);
    expect(() => readPlan('missing.json', dir)).toThrow(/^Cannot read missing\.json: no such file or directory$/);
  });
  it('reads .tf files sorted, skipping .terraform and other extensions', () => {
    expect(readTfDir('tf', dir).map((f) => f.name)).toEqual(['tf/a.tf', 'tf/b.tf', 'tf/sub/c.tf']);
  });
  it('rejects a missing directory', () => {
    expect(() => readTfDir('nope', dir)).toThrow(UsageError);
  });
});
