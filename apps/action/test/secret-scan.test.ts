/**
 * Proves scripts/secret-scan.mjs looks inside apps/action/dist and demo/, and flags a planted secret-like value.
 * The planted values are built from parts so that this file itself holds no secret-like string.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPO } from './helpers';

const script = join(REPO, 'scripts', 'secret-scan.mjs');
const scan = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
const fakeKey = 'AKIA' + 'Z'.repeat(16);

describe('secret scan coverage', () => {
  it('the real apps/action/dist is in the scanned file list, and node_modules is not', () => {
    const r = scan(REPO, '--list');
    expect(r.status, r.stderr).toBe(0);
    const list = r.stdout.split(/\r?\n/);
    expect(list).toContain('apps/action/dist/index.js');
    expect(list.some((f) => f.startsWith('node_modules/'))).toBe(false);
  });

  describe('in a temporary copy of the layout', () => {
    let dir = '';
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
      for (const d of ['apps/action/dist', 'apps/web/dist', 'demo/door', 'node_modules/x']) mkdirSync(join(dir, d), { recursive: true });
      writeFileSync(join(dir, 'apps/action/dist/index.js'), `var k = "${fakeKey}";`);
      writeFileSync(join(dir, 'demo/door/main.tf'), `# ${fakeKey}\n`);
      writeFileSync(join(dir, 'apps/web/dist/out.js'), `var k = "${fakeKey}";`);
      writeFileSync(join(dir, 'node_modules/x/i.js'), `var k = "${fakeKey}";`);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('flags a secret-like value in the action bundle and in demo/, and still skips other build output', () => {
      const r = scan(dir);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(join('apps', 'action', 'dist', 'index.js'));
      expect(r.stderr).toContain(join('demo', 'door', 'main.tf'));
      expect(r.stderr).not.toContain(join('apps', 'web', 'dist'));
      expect(r.stderr).not.toContain('node_modules');
      expect(r.stderr).not.toContain(fakeKey);
    });

    it('allows the fake fixture keys', () => {
      writeFileSync(join(dir, 'apps/action/dist/index.js'), 'var k = "AKIAEXAMPLEHAUNTED01";');
      writeFileSync(join(dir, 'demo/door/main.tf'), '# nothing\n');
      expect(scan(dir).status).toBe(0);
    });
  });
});
