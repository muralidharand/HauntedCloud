import { describe, expect, it } from 'vitest';
import {
  COMMENT_MARKER, COMMENT_MAX_CHARS, MERMAID_MAX_NODES, MERMAID_MAX_PATHS, PLAIN_VOCABULARY, detectionText, escapeMarkdown,
  filterByMinRisk, hiddenText, mermaidLabel, renderComment, renderMermaid, renderSarif, sarifItemFromChange, sarifUri, summaryLine, withSourceEvidence,
  type Vocabulary,
} from '../../src/index';
import { HOSTILE, hostileNodes, makeChange, makePath, makeReport } from './helpers';

const door: Vocabulary = { change: 'PR', entryPoint: ['haunted door', 'haunted doors'], attackPath: ['ghost trail', 'ghost trails'], crownJewel: ['golden pumpkin', 'golden pumpkins'] };
const chain = (name: string, score = 80) => makeChange({ nodes: ['internet', `entry:${name}`, 'compute:aws_instance.web', 'data:aws_s3_bucket.vault'], score });

describe('summaryLine', () => {
  it('says there is no change', () => {
    expect(summaryLine(makeReport(), PLAIN_VOCABULARY)).toBe('No change to attack paths');
  });
  it('uses the vocabulary and drops zero clauses', () => {
    const r = makeReport([chain('a')], [], { newEntryPoints: ['entry:a'] });
    expect(summaryLine(r, door)).toBe('This PR opens 1 new haunted door and 1 new ghost trail.');
    expect(summaryLine(makeReport([chain('a'), chain('b')]), PLAIN_VOCABULARY)).toBe('This change opens 2 new attack paths.');
  });
  it('names closed paths', () => {
    expect(summaryLine(makeReport([], [chain('a')]), PLAIN_VOCABULARY)).toBe('This change closes 1 attack path.');
    expect(summaryLine(makeReport([chain('a')], [chain('b'), chain('c')]), PLAIN_VOCABULARY)).toBe('This change opens 1 new attack path, and closes 2 attack paths.');
  });
});

describe('hiddenText', () => {
  it('uses the exact wording', () => {
    expect(hiddenText(1, 40)).toBe('1 path below risk 40 not shown');
    expect(hiddenText(3, 40)).toBe('3 paths below risk 40 not shown');
    expect(hiddenText(0, 40)).toBe('');
  });
  it('splits shown and hidden', () => {
    const r = filterByMinRisk([{ risk: { score: 10 } }, { risk: { score: 40 } }, { risk: { score: 90 } }], 40);
    expect(r.shown.length).toBe(2);
    expect(r.hidden.length).toBe(1);
    expect(filterByMinRisk([{ risk: { score: 1 } }], undefined).hidden).toEqual([]);
  });
});

describe('detectionText', () => {
  it('names the first logged step, silence or unknown', () => {
    expect(detectionText({ label: 'partly visible', firstLoggedStep: 3, stepCount: 4, silentSteps: 2, stealth: 0.5 })).toBe('first seen at step 3 of 4');
    expect(detectionText({ label: 'silent end to end', firstLoggedStep: null, stepCount: 4, silentSteps: 4, stealth: 1 })).toBe('never logged');
    expect(detectionText({ label: 'visibility unknown', firstLoggedStep: null, stepCount: 4, silentSteps: 0, stealth: 0 })).toBe('visibility unknown');
  });
});

describe('Mermaid', () => {
  it('escapes hostile characters in labels', () => {
    const label = mermaidLabel(HOSTILE);
    for (const ch of ['"', '<', '>', '[', ']', '|', '`', '\\', '$', '{', '\n']) expect(label.includes(ch)).toBe(false);
    expect(label).toContain('#34;');
  });
  it('renders hostile names without injecting syntax', () => {
    const { source } = renderMermaid([{ path: makePath({ nodes: hostileNodes }) }]);
    expect(source.startsWith('flowchart LR')).toBe(true);
    const lines = source.split('\n');
    // every node line is `  nK["label"]` with a label free of quotes and brackets
    for (const line of lines.filter((l) => /^ {2}n\d+\[/.test(l))) {
      const m = /^ {2}n\d+\["([^"\]]*)"\]$/.exec(line);
      expect(m).not.toBeNull();
    }
    expect(source).not.toContain('<');
    expect(source).toContain('classDef door');
    expect(source).toContain('classDef jewel');
  });
  it('cuts long labels at 48 characters', () => {
    expect(mermaidLabel('x'.repeat(100)).length).toBe(48);
    expect(mermaidLabel('x'.repeat(100)).endsWith('...')).toBe(true);
  });
  it('draws shared edges once and cuts at 5 paths', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ path: makePath({ nodes: ['internet', `entry:d${i}`, 'compute:shared', 'data:vault'] }) }));
    const r = renderMermaid(many);
    expect(r.note).toContain(`${MERMAID_MAX_PATHS} of 8`);
    expect(r.source.match(/-->\|"read"\|/g)?.length).toBe(1);
    expect(r.source).toContain('%% cut');
  });
  it('cuts at 30 nodes', () => {
    const big = Array.from({ length: 4 }, (_, i) => ({ path: makePath({ nodes: ['internet', ...Array.from({ length: 10 }, (_, j) => `compute:p${i}n${j}`), 'data:vault'] }) }));
    const r = renderMermaid(big);
    const nodes = r.source.split('\n').filter((l) => /^ {2}n\d+\[/.test(l)).length;
    expect(nodes).toBeLessThanOrEqual(MERMAID_MAX_NODES);
    expect(r.note).not.toBe('');
  });
});

describe('renderComment', () => {
  it('starts with the marker and has the heading and summary', () => {
    const body = renderComment(makeReport(), {});
    expect(body.split('\n').slice(0, 3)).toEqual([COMMENT_MARKER, '## Attack path check', 'No change to attack paths']);
  });
  it('leaves the marker out on request and adds the footer', () => {
    const body = renderComment(makeReport(), { marker: false, version: '0.1.0' });
    expect(body.startsWith('## Attack path check')).toBe(true);
    expect(body).toContain('<sub>haunted 0.1.0</sub>');
  });
  it('escapes table cells', () => {
    const body = renderComment(makeReport([makeChange({ nodes: hostileNodes })]));
    const rowLine = body.split('\n').find((l) => l.startsWith('| New'));
    expect(rowLine).toBeDefined();
    // a cell separator only where the table has one: 5 columns => 6 unescaped pipes
    expect((rowLine as string).replace(/\\\|/g, '').split('|').length - 1).toBe(6);
    expect(rowLine).not.toMatch(/[<>]/);
    expect(rowLine).not.toMatch(/(?<!\\)`/);
    expect(rowLine).not.toContain('\n');
    expect(escapeMarkdown('a|b')).toBe('a\\|b');
    expect(escapeMarkdown('a_b')).toBe('a_b');
  });
  it('lists new then closed with severity, risk and detection', () => {
    const body = renderComment(makeReport([chain('a', 82)], [makeChange({ nodes: ['internet', 'entry:old', 'data:vault'], conditional: true, score: 30 })]));
    expect(body).toContain('| New | critical | 82 | internet → a → aws_instance.web → aws_s3_bucket.vault | visibility unknown |');
    expect(body).toMatch(/\| Closed \| high \| 30 \|/);
    expect(body).toContain('```mermaid');
  });
  it('states the hidden count under the table', () => {
    const body = renderComment(makeReport([chain('a', 82), chain('b', 10), chain('c', 5)]), { minRisk: 40 });
    expect(body).toContain('2 paths below risk 40 not shown');
    expect(renderComment(makeReport([chain('a', 82)]), { minRisk: 40 })).not.toContain('not shown');
  });
  it('wraps fixes in details and lists detection changes', () => {
    const step = { key: 'a|read|b', from: 'a', to: 'b', kind: 'read', before: true, after: false, evidence: { file: 'main.tf', line: 7 }, paths: [] };
    const body = renderComment(makeReport([], [], { silencedSteps: [step] }), { fixes: [{ title: 'Restrict <cidr>', body: '```diff\n-x\n+y\n```' }] });
    expect(body).toContain('<details><summary>Restrict &lt;cidr&gt;</summary>');
    expect(body).toContain('### Detection changes');
    expect(body).toContain('a → b (read) became silent (main.tf:7)');
  });
  it('stays within the size limit for 500 paths and keeps the marker, heading and summary', () => {
    const paths = Array.from({ length: 500 }, (_, i) => makeChange({ nodes: ['internet', `entry:${'x'.repeat(60)}${i}`, `compute:${'y'.repeat(60)}${i}`, 'data:vault'] }, i));
    const fixes = Array.from({ length: 40 }, (_, i) => ({ title: `fix ${i}`, body: `\`\`\`diff\n${'+line\n'.repeat(400)}\`\`\`` }));
    const body = renderComment(makeReport(paths, paths), { fixes });
    expect(body.length).toBeLessThanOrEqual(COMMENT_MAX_CHARS);
    expect(body.startsWith(`${COMMENT_MARKER}\n## Attack path check\nThis change opens 500 new attack paths, and closes 500 attack paths.`)).toBe(true);
    expect(body).toMatch(/\d+ more not shown; see the SARIF or job log/);
  });
});

describe('renderSarif', () => {
  const run = (items: ReturnType<typeof sarifItemFromChange>[], o: { minRisk?: number } = {}) =>
    JSON.parse(renderSarif(items, { version: '0.1.0', ...o })).runs[0];
  it('uses the first known line as location and the rest as related locations', () => {
    const c = makeChange({ nodes: ['internet', 'entry:a', 'compute:b', 'data:c'], lines: [5, 0, 9] });
    const r = run([sarifItemFromChange(c)]).results[0];
    expect(r.ruleId).toBe('HC-PATH-001');
    expect(r.level).toBe('error');
    expect(r.locations[0].physicalLocation.region.startLine).toBe(5);
    expect(r.locations[0].physicalLocation.artifactLocation).toEqual({ uri: 'main.tf', uriBaseId: '%SRCROOT%' });
    expect(r.relatedLocations).toHaveLength(1);
    expect(r.relatedLocations[0].message.text).toBe('step 3: b to c');
  });
  it('has several related locations when several steps are known', () => {
    const c = makeChange({ nodes: ['internet', 'entry:a', 'compute:b', 'data:c'], lines: [5, 6, 9] });
    expect(run([sarifItemFromChange(c)]).results[0].relatedLocations.map((l: { id: number }) => l.id)).toEqual([2, 3]);
  });
  it('has no locations when no line is known, and warns for conditional paths', () => {
    const c = makeChange({ nodes: ['internet', 'entry:a', 'data:c'], lines: [0, 0], conditional: true });
    const r = run([sarifItemFromChange(c)]).results[0];
    expect(r.locations).toBeUndefined();
    expect(r.relatedLocations).toBeUndefined();
    expect(r.level).toBe('warning');
  });
  it('states the hidden count and never truncates', () => {
    const items = Array.from({ length: 300 }, (_, i) => sarifItemFromChange(makeChange({ nodes: ['internet', `entry:${i}`, 'data:c'], score: i < 100 ? 10 : 80 }, i)));
    const r = run(items, { minRisk: 40 });
    expect(r.results).toHaveLength(200);
    expect(r.properties.hiddenBelowRisk).toBe(100);
    expect(r.invocations[0].toolExecutionNotifications[0]).toEqual({ level: 'note', message: { text: '100 paths below risk 40 not shown' } });
    expect(run(items).results).toHaveLength(300);
    expect(run(items).invocations).toBeUndefined();
  });
  it('contains no absolute path, timestamp or machine name', () => {
    const c = makeChange({ nodes: ['internet', 'entry:a', 'data:c'], file: '.\\infra\\main.tf' });
    const text = renderSarif([sarifItemFromChange(c)], { version: '0.1.0' });
    expect(text).not.toMatch(/(?<![A-Za-z])[A-Za-z]:[\\/]|"\/(home|Users|tmp)/);
    expect(JSON.parse(text).runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe('infra/main.tf');
    expect(sarifUri('/work/repo/a b.tf', '/work/repo')).toBe('a%20b.tf');
  });
});
describe('readable paths and crown jewel line', () => {
  it('lists newly reachable crown jewels as addresses under the summary, and omits the line when none', () => {
    const r = makeReport([chain('a')], [], { newlyReachableJewels: ['data:aws_s3_bucket.vault', 'secret:aws_secretsmanager_secret.k'] });
    const body = renderComment(r);
    expect(body).toContain('New crown jewels at risk: aws_s3_bucket.vault, aws_secretsmanager_secret.k');
    expect(renderComment(makeReport([chain('a')]))).not.toContain('at risk');
  });
  it('labels Mermaid nodes with addresses, internet first', () => {
    const m = renderMermaid([chain('a')]);
    expect(m.source).toContain('n0["internet"]');
    expect(m.source).toContain('n2["aws_instance.web"]');
    expect(m.source).not.toContain('compute:');
  });
  it('falls back to the resource block line when the step has no evidence and a .tf is given', () => {
    const c = makeChange({ nodes: ['internet', 'entry:aws_thing.a', 'compute:aws_thing.b', 'data:aws_thing.c'], lines: [0, 0, 0] });
    const tf = { name: 'main.tf', text: 'resource "aws_thing" "x" {\n}\n\nresource "aws_thing" "a" {\n}\nresource "aws_thing" "c" {\n}\n' };
    const item = withSourceEvidence(sarifItemFromChange(c), [tf]);
    expect(item.evidence).toEqual([{ step: 0, file: 'main.tf', line: 4 }, { step: 2, file: 'main.tf', line: 6 }]);
    const r = JSON.parse(renderSarif([item], { version: '0.1.0' })).runs[0].results[0];
    expect(r.locations[0].physicalLocation.region.startLine).toBe(4);
    expect(r.relatedLocations).toHaveLength(1);
    expect(withSourceEvidence(sarifItemFromChange(c), []).evidence).toEqual([]);
  });
});