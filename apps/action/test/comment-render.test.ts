import { COMMENT_MARKER, COMMENT_MAX_CHARS, PLAIN_VOCABULARY, renderComment, type StepChange } from '@hauntedcloud/engine';
import { THEMED_VOCABULARY } from '@hauntedcloud/theme';
import { describe, expect, it } from 'vitest';
import { makeChange, makeReport } from './helpers';

const A = ['internet', 'compute:aws_instance.web', 'identity:aws_iam_role.web', 'data:aws_s3_bucket.customers'];
const detection = { label: 'partly visible' as const, firstLoggedStep: 3, stepCount: 3, silentSteps: 2, stealth: 0.67 };
const opts = { vocabulary: THEMED_VOCABULARY, marker: true, version: '0.1.0' };

const silenced: StepChange = {
  key: 'compute:aws_instance.web|runs-as|identity:aws_iam_role.web',
  from: 'compute:aws_instance.web',
  to: 'identity:aws_iam_role.web',
  kind: 'runs-as',
  before: true,
  after: false,
  evidence: { file: 'main.tf', line: 31 },
  paths: [A.join('>')],
};

describe('PR comment rendering (themed vocabulary)', () => {
  it('no change', () => {
    const body = renderComment(makeReport(), opts);
    expect(body).toMatchSnapshot();
    expect(body).toContain('No change to attack paths');
  });

  it('one new path', () => {
    const body = renderComment(makeReport([makeChange({ nodes: A }, 0, detection)], [], { newEntryPoints: ['compute:aws_instance.web'] }), {
      ...opts,
      fixes: [{ title: 'Fix for the new paths (diff)', body: '````diff\n- cidr_blocks = ["0.0.0.0/0"]\n+ cidr_blocks = ["10.0.0.0/8"]\n````' }],
    });
    expect(body).toMatchSnapshot();
    expect(body).toContain('This PR opens 1 new haunted door');
    expect(body).toContain('```mermaid');
  });

  it('many new paths are cut to the size limit and keep the marker', () => {
    const many = Array.from({ length: 500 }, (_, i) => makeChange({ nodes: ['internet', `compute:aws_instance.web${i}`, `identity:aws_iam_role.r${i}`, `data:aws_s3_bucket.b${i}`], score: 90 - (i % 40) }, i));
    const body = renderComment(makeReport(many), opts);
    expect(body.length).toBeLessThanOrEqual(COMMENT_MAX_CHARS);
    expect(body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(body).toContain('more not shown');
    expect(body).toMatchSnapshot();
  });

  it('a closed path only', () => {
    const body = renderComment(makeReport([], [makeChange({ nodes: A })]), opts);
    expect(body).toMatchSnapshot();
    expect(body).toContain('Closed');
    expect(body).not.toContain('```mermaid');
  });

  it('a silenced step', () => {
    const body = renderComment(makeReport([], [], { silencedSteps: [silenced] }), opts);
    expect(body).toMatchSnapshot();
    expect(body).toContain('main.tf:31');
  });

  it('a hostile name cannot break the table or the diagram', () => {
    const hostile = 'data:x"]\n```\n<script>alert(1)</script>|`${evil}`\\';
    const body = renderComment(makeReport([makeChange({ nodes: ['internet', 'compute:aws_instance.web', hostile] })]), opts);
    expect(body).toMatchSnapshot();
    expect(body).not.toContain('<script>');
    const mermaid = body.slice(body.indexOf('```mermaid') + 10, body.indexOf('\n```\n', body.indexOf('```mermaid') + 10));
    const labels = [...mermaid.matchAll(/\["(.*?)"\]/g)].map((m) => m[1] as string);
    expect(labels.length).toBeGreaterThan(2);
    for (const label of labels) for (const ch of ['<', '>', '`', '\\', '$', '{', '|', '[', ']']) expect(label.includes(ch), `raw ${JSON.stringify(ch)} in label ${label}`).toBe(false);
  });

  it('the plain vocabulary keeps the themed words out', () => {
    const body = renderComment(makeReport([makeChange({ nodes: A })]), { ...opts, vocabulary: PLAIN_VOCABULARY });
    expect(body).toMatch(/This change opens 1 new attack path|This change opens/);
    expect(body).not.toMatch(/haunted door|ghost trail/);
  });
});
