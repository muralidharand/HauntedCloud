import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMENT_MARKER } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { run } from '../src/main';
import { housePlan, MockClient, recordingHost, REPO, tempDir } from './helpers';

const BASE = housePlan('manor');
const HEAD = housePlan('asylum');
const inputs = (extra: Record<string, string> = {}): Record<string, string> => ({ 'base-plan': BASE, 'head-plan': HEAD, 'github-token': 'ghs_notarealtoken', ...extra });

const schema = JSON.parse(readFileSync(join(REPO, 'packages', 'engine', 'test', 'report', 'schemas', 'sarif-2.1.0.json'), 'utf8')) as Record<string, unknown>;
delete schema.$schema;
delete schema.id;
const ajv = new Ajv({ strict: false, allErrors: true });
// ajv-formats is CommonJS: depending on the loader the default import is the function or a namespace with default.
const formats = ((addFormats as unknown as { default?: typeof addFormats }).default ?? addFormats) as typeof addFormats;
formats(ajv);
const validateSarif = ajv.compile(schema);

describe('action main flow', () => {
  it('posts one comment, sets the outputs and fails on a new path', async () => {
    const r = recordingHost(inputs());
    await run(r.host);
    expect(r.client.comments).toHaveLength(1);
    expect(r.client.comments[0]?.body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(r.outputs).toMatchObject({ 'new-paths': '2', 'closed-paths': '1', 'new-entry-points': '1', critical: '2', failed: 'true', 'sarif-file': '' });
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toContain('new-path');
  });

  it('fail-on never reports failed=false and does not fail the step', async () => {
    const r = recordingHost(inputs({ 'fail-on': 'never' }));
    await run(r.host);
    expect(r.outputs.failed).toBe('false');
    expect(r.failed).toEqual([]);
  });

  it('a second run updates the same comment', async () => {
    const client = new MockClient();
    await run(recordingHost(inputs({ 'fail-on': 'never' }), { client }).host);
    await run(recordingHost(inputs({ 'fail-on': 'never', theme: 'plain' }), { client }).host);
    expect(client.comments).toHaveLength(1);
    expect(client.calls.filter((c) => c === 'create')).toHaveLength(1);
    expect(client.calls.some((c) => c.startsWith('update'))).toBe(true);
  });

  it('the same plan on both sides still posts a "no change" comment and passes', async () => {
    const r = recordingHost(inputs({ 'head-plan': BASE }));
    await run(r.host);
    expect(r.client.comments[0]?.body).toContain('No change to attack paths');
    expect(r.outputs).toMatchObject({ 'new-paths': '0', failed: 'false' });
    expect(r.failed).toEqual([]);
  });

  it('min-risk leaves paths out and says how many', async () => {
    const r = recordingHost(inputs({ 'min-risk': '81', 'fail-on': 'never' }));
    await run(r.host);
    expect(r.client.comments[0]?.body).toContain('path below risk 81 not shown');
  });

  it('min-risk never turns a pass into a fail (all new paths hidden: no failure by paths)', async () => {
    const r = recordingHost(inputs({ 'min-risk': '100', 'fail-on': 'critical' }));
    await run(r.host);
    expect(r.outputs.failed).toBe('false');
  });

  it('writes a located SARIF file that validates against the 2.1.0 schema', async () => {
    const dir = tempDir();
    const r = recordingHost(inputs({ 'sarif-output': join(dir, 'out', 'result.sarif'), 'tf-dir': join(REPO, 'fixtures', 'haunted-houses', 'asylum'), 'fail-on': 'never' }));
    await run(r.host);
    const file = join(dir, 'out', 'result.sarif');
    expect(existsSync(file)).toBe(true);
    const log = JSON.parse(readFileSync(file, 'utf8'));
    expect(validateSarif(log), JSON.stringify(validateSarif.errors?.slice(0, 3))).toBe(true);
    expect(log.runs[0].results).toHaveLength(2);
    for (const result of log.runs[0].results) expect(result.locations).toHaveLength(1);
    expect(r.outputs['sarif-file']).toBe(join(dir, 'out', 'result.sarif'));
  });

  it('writes no SARIF file for paths with no location and says why in the job summary', async () => {
    const dir = tempDir();
    const r = recordingHost(inputs({ 'sarif-output': join(dir, 'out', 'result.sarif'), 'fail-on': 'never' }));
    await run(r.host);
    expect(existsSync(join(dir, 'out', 'result.sarif'))).toBe(false);
    expect(r.outputs['sarif-file']).toBe('');
    expect(r.summary.join('\n')).toContain('No SARIF file was written');
  });
  it('a non-PR event writes the job summary and posts nothing', async () => {
    const r = recordingHost(inputs({ 'fail-on': 'never' }), { pr: null });
    await run(r.host);
    expect(r.clientCalls.created).toBe(0);
    expect(r.summary).toHaveLength(1);
    expect(r.client.calls).toEqual([]);
  });

  it('a refused token (403) writes the summary, notices and still applies fail-on', async () => {
    const client = new MockClient([], { on: 'create', status: 403 });
    const r = recordingHost(inputs(), { client });
    await run(r.host);
    expect(r.summary).toHaveLength(1);
    expect(r.notices.join(' ')).toContain('403');
    expect(r.outputs.failed).toBe('true');
    expect(r.failed).toHaveLength(1);
  });

  it('comment: summary and comment: off', async () => {
    const s = recordingHost(inputs({ comment: 'summary', 'fail-on': 'never' }));
    await run(s.host);
    expect(s.summary).toHaveLength(1);
    expect(s.clientCalls.created).toBe(0);
    const o = recordingHost(inputs({ comment: 'off', 'fail-on': 'never' }));
    await run(o.host);
    expect(o.summary).toEqual([]);
    expect(o.clientCalls.created).toBe(0);
  });

  it('dry-run prints the body to stdout and makes no GitHub call', async () => {
    const r = recordingHost(inputs({ 'fail-on': 'never' }), { env: { HAUNTEDCLOUD_DRY_RUN: '1' } });
    await run(r.host);
    expect(r.stdout.join('').startsWith(COMMENT_MARKER)).toBe(true);
    expect(r.clientCalls.created).toBe(0);
    expect(r.summary).toEqual([]);
    expect(r.outputs['new-paths']).toBe('2');
  });

  it('the dry-run input works too', async () => {
    const r = recordingHost(inputs({ 'dry-run': 'true', 'fail-on': 'never' }));
    await run(r.host);
    expect(r.stdout).toHaveLength(1);
    expect(r.clientCalls.created).toBe(0);
  });

  it('never prints a fixture secret in the body', async () => {
    const r = recordingHost(inputs({ 'fail-on': 'never', 'dry-run': 'true' }));
    await run(r.host);
    expect(r.stdout.join('')).not.toMatch(/AKIAEXAMPLE|EXAMPLE-/);
  });
});

describe('invalid input posts nothing and names the input', () => {
  const cases: [string, Record<string, string>, string][] = [
    ['missing base plan', { 'base-plan': join(REPO, 'no-such-file.json') }, "'base-plan'"],
    ['missing head plan', { 'head-plan': join(REPO, 'no-such-file.json') }, "'head-plan'"],
    ['empty base-plan', { 'base-plan': '' }, "'base-plan'"],
    ['bad fail-on', { 'fail-on': 'sometimes' }, "'fail-on'"],
    ['bad comment mode', { comment: 'loud' }, "'comment'"],
    ['bad theme', { theme: 'pink' }, "'theme'"],
    ['min-risk out of range', { 'min-risk': '101' }, "'min-risk'"],
    ['min-risk not a number', { 'min-risk': 'high' }, "'min-risk'"],
    ['missing tf-dir', { 'tf-dir': join(REPO, 'no-such-dir') }, "'tf-dir'"],
  ];
  it.each(cases)('%s', async (_name, extra, input) => {
    const r = recordingHost(inputs(extra));
    await run(r.host);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toContain(input);
    expect(r.clientCalls.created).toBe(0);
    expect(r.summary).toEqual([]);
    expect(r.outputs).toEqual({});
  });

  it('an invalid plan file', async () => {
    const dir = tempDir();
    const bad = join(dir, 'bad.json');
    (await import('node:fs')).writeFileSync(bad, '{ not json');
    const r = recordingHost(inputs({ 'head-plan': bad }));
    await run(r.host);
    expect(r.failed[0]).toContain("'head-plan'");
    expect(r.clientCalls.created).toBe(0);
  });

  it('error text carries no absolute path', async () => {
    const r = recordingHost(inputs({ 'base-plan': join(REPO, 'no-such-file.json') }));
    await run(r.host);
    expect(r.failed[0]).not.toContain(REPO);
  });
});
