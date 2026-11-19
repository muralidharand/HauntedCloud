import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/main';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const manor = readFileSync(join(root, 'fixtures', 'haunted-houses', 'manor', 'plan.json'), 'utf8');

/** The manor with the web role's `s3:*` replaced: no way to the bucket, so no attack path. */
const noPath = manor.split('s3:*').join('ec2:DescribeInstances');
/** The manor where the same statement only applies under an IAM Condition: the path exists through a conditional step. */
const conditional = manor.split('\\"Resource\\":\\"*\\"}]}').join('\\"Resource\\":\\"*\\",\\"Condition\\":{\\"StringEquals\\":{\\"aws:SourceVpc\\":\\"vpc-example\\"}}}]}');

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'haunted-exit-'));
  writeFileSync(join(dir, 'certain.json'), manor);
  writeFileSync(join(dir, 'none.json'), noPath);
  writeFileSync(join(dir, 'conditional.json'), conditional);
  writeFileSync(join(dir, 'broken.json'), '{"not":"a plan"');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[]): { code: number; out: string; err: string } {
  let out = '';
  let err = '';
  const code = runCli(args, {
    cwd: dir,
    env: {},
    stdoutIsTTY: false,
    write: (stream, text) => {
      if (stream === 'stdout') out += text;
      else err += text;
    },
  });
  return { code, out, err };
}

describe('exit codes: scan', () => {
  // outcome file, flags, expected exit code
  const table: Array<[string, string, string[], number]> = [
    ['certain path', 'certain.json', [], 0],
    ['certain path', 'certain.json', ['--fail-on', 'never'], 0],
    ['certain path', 'certain.json', ['--fail-on', 'critical'], 1],
    ['certain path', 'certain.json', ['--fail-on', 'high'], 1],
    ['certain path, min-risk below the score', 'certain.json', ['--fail-on', 'critical', '--min-risk', '50'], 1],
    ['certain path, min-risk above the score', 'certain.json', ['--fail-on', 'critical', '--min-risk', '95'], 0],
    ['certain path, min-risk above the score', 'certain.json', ['--fail-on', 'high', '--min-risk', '95'], 0],
    ['conditional-only path', 'conditional.json', ['--fail-on', 'critical'], 0],
    ['conditional-only path', 'conditional.json', ['--fail-on', 'high'], 1],
    ['conditional-only path', 'conditional.json', ['--fail-on', 'never'], 0],
    ['no path', 'none.json', ['--fail-on', 'critical'], 0],
    ['no path', 'none.json', ['--fail-on', 'high'], 0],
  ];
  it.each(table)('%s %s %j exits %i', (_name, file, flags, expected) => {
    expect(run(['scan', file, ...flags]).code).toBe(expected);
  });

  it('prints the full output before exiting 1', () => {
    const r = run(['scan', 'certain.json', '--fail-on', 'critical']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('critical');
  });

  it('shows the severity high for the conditional-only path', () => {
    expect(run(['scan', 'conditional.json']).out).toContain('[high]');
  });
});

describe('exit codes: diff', () => {
  const table: Array<[string, string, string, string[], number]> = [
    ['new path', 'none.json', 'certain.json', [], 1],
    ['new path', 'none.json', 'certain.json', ['--fail-on', 'new-path'], 1],
    ['new path', 'none.json', 'certain.json', ['--fail-on', 'critical'], 1],
    ['new path', 'none.json', 'certain.json', ['--fail-on', 'high'], 1],
    ['new path', 'none.json', 'certain.json', ['--fail-on', 'never'], 0],
    ['new conditional path', 'none.json', 'conditional.json', ['--fail-on', 'new-path'], 1],
    ['new conditional path', 'none.json', 'conditional.json', ['--fail-on', 'critical'], 0],
    ['new conditional path', 'none.json', 'conditional.json', ['--fail-on', 'high'], 1],
    ['new path, min-risk above the score', 'none.json', 'certain.json', ['--fail-on', 'critical', '--min-risk', '95'], 0],
    ['new path, min-risk above the score', 'none.json', 'certain.json', ['--fail-on', 'high', '--min-risk', '95'], 0],
    ['new path, min-risk above the score (jewel newly reachable)', 'none.json', 'certain.json', ['--fail-on', 'new-path', '--min-risk', '95'], 1],
    ['new path, min-risk below the score', 'none.json', 'certain.json', ['--fail-on', 'critical', '--min-risk', '50'], 1],
    ['no change', 'certain.json', 'certain.json', [], 0],
    ['no change', 'certain.json', 'certain.json', ['--fail-on', 'high'], 0],
    ['no change', 'none.json', 'none.json', ['--fail-on', 'critical'], 0],
    ['closed path only', 'certain.json', 'none.json', [], 0],
    ['closed path only', 'certain.json', 'none.json', ['--fail-on', 'high'], 0],
  ];
  it.each(table)('%s (%s to %s) %j exits %i', (_name, base, head, flags, expected) => {
    expect(run(['diff', '--base', base, '--head', head, ...flags]).code).toBe(expected);
  });
});

describe('exit codes: usage and input errors are 2', () => {
  const bad: Array<[string, string[]]> = [
    ['scan rejects --fail-on new-path', ['scan', 'certain.json', '--fail-on', 'new-path']],
    ['unknown --fail-on value', ['scan', 'certain.json', '--fail-on', 'sometimes']],
    ['diff with an unknown --fail-on value', ['diff', '--base', 'none.json', '--head', 'certain.json', '--fail-on', 'x']],
    ['--min-risk above 100', ['scan', 'certain.json', '--min-risk', '101']],
    ['--min-risk below 0', ['scan', 'certain.json', '--min-risk=-1']],
    ['--min-risk not a number', ['scan', 'certain.json', '--min-risk', 'abc']],
    ['--min-risk not an integer', ['scan', 'certain.json', '--min-risk', '1.5']],
    ['unknown flag', ['scan', 'certain.json', '--nope']],
    ['unknown command', ['frobnicate']],
    ['scan without a plan', ['scan']],
    ['two format flags (json, markdown)', ['scan', 'certain.json', '--json', '--markdown']],
    ['two format flags (markdown, sarif)', ['scan', 'certain.json', '--markdown', '--sarif']],
    ['three format flags', ['scan', 'certain.json', '--json', '--markdown', '--sarif']],
    ['diff with two format flags', ['diff', '--base', 'none.json', '--head', 'certain.json', '--json', '--sarif']],
    ['missing plan file', ['scan', 'missing.json']],
    ['invalid plan file', ['scan', 'broken.json']],
    ['missing --tf directory', ['scan', 'certain.json', '--tf', 'no-such-dir']],
    ['diff without --head', ['diff', '--base', 'none.json']],
    ['diff with a missing base', ['diff', '--base', 'missing.json', '--head', 'certain.json']],
    ['diff with an invalid head', ['diff', '--base', 'none.json', '--head', 'broken.json']],
  ];
  it.each(bad)('%s', (_name, args) => {
    const r = run(args);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
  });

  it('uses only the codes 0, 1 and 2 and prints --help and --version with 0', () => {
    expect(run(['--help']).code).toBe(0);
    expect(run(['--version']).code).toBe(0);
  });
});
