import { describe, expect, it } from 'vitest';
import { proposeFixes, renderPatch, renderUnifiedDiff, type FixPlan, type ParameterValues, type RemediationContext, type TextPlan } from '../../src/remediation';
import { locateResourceBlock, locateResourceBlocks, parse, topLevelAttributes } from '../../src/remediation/text/hcl-block';
import { tokenize } from '../../src/remediation/text/lexer';
import { fieldStrings, locatePolicy } from '../../src/remediation/text/policy-edit';
import { renderPlans } from '../../src/remediation/text/render-plan';
import { applyUnifiedDiff } from './diff-applier';
import { contextFromRaw, loadHouse } from './helpers';
import { policyOf } from './scenarios';

const ctxOf = (house: string): RemediationContext => {
  const l = loadHouse(house);
  return contextFromRaw(l.raw, l, l.requiredAccess, l.tf);
};

describe('lexer and block locator', () => {
  const res = (body: string, name = 'x', eol = '\n'): string => `# comment { with brace${eol}resource "aws_thing" "${name}" {${eol}${body}${eol}}${eol}`;

  it('finds the block, ignoring braces in strings, comments, interpolation and heredocs', () => {
    const text = res(
      [
        '  a = "close } brace"',
        '  # } in a comment',
        '  b = "${var.x != "}" ? "{" : "y"}"',
        '  c = <<EOT',
        '} not the end',
        'EOT',
        '  /* } */ d = 1',
        '  e = { f = "}" }',
      ].join('\n'),
    );
    const blocks = locateResourceBlocks(parse(text), 'aws_thing', 'x');
    expect(blocks).toHaveLength(1);
    const block = blocks[0];
    expect(text.slice(block?.start, block?.end).startsWith('resource "aws_thing" "x" {')).toBe(true);
    expect(text.slice(block?.start, block?.end).endsWith('}')).toBe(true);
    expect(text.slice(block?.end).trim()).toBe('');
    expect(topLevelAttributes(parse(text), block as never).map((a) => a.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('behaves the same with CRLF line endings', () => {
    const lf = res('  a = 1\n  b = [\n    "x",\n    "y"\n  ]');
    const crlf = lf.replace(/\n/g, '\r\n');
    const names = (t: string) => topLevelAttributes(parse(t), locateResourceBlocks(parse(t), 'aws_thing', 'x')[0] as never).map((a) => a.name);
    expect(names(crlf)).toEqual(names(lf));
  });

  it('knows $${ is literal text', () => {
    const tokens = tokenize('a = "$${not} } still in the string"');
    expect(tokens.filter((t) => t.kind === 'string')).toHaveLength(1);
  });

  it('reports why a block cannot be used', () => {
    const files = [{ name: 'a.tf', text: res('  a = 1') + res('  a = 2') }];
    expect(locateResourceBlock(files, 'aws_thing.x')).toMatchObject({ ok: false, reason: 'ambiguous' });
    expect(locateResourceBlock(files, 'aws_thing.y')).toMatchObject({ ok: false, reason: 'not-found' });
    expect(locateResourceBlock(files, 'module.m.aws_thing.x')).toMatchObject({ ok: false, reason: 'module' });
    expect(locateResourceBlock(files, 'aws_thing.x[0]')).toMatchObject({ ok: false, reason: 'indexed' });
    expect(locateResourceBlock([{ name: 'b.tf', text: res('  count = 2\n  a = 1') }], 'aws_thing.x')).toMatchObject({ ok: false, reason: 'indexed' });
    expect(locateResourceBlock([{ name: 'a.tf', text: res('  a = 1') }, { name: 'b.tf', text: res('  a = 1') }], 'aws_thing.x')).toMatchObject({ ok: false, reason: 'ambiguous' });
  });

  it('two resources of one type with different names are told apart', () => {
    const text = res('  a = 1', 'one') + res('  a = 2', 'two');
    const files = [{ name: 'a.tf', text }];
    const two = locateResourceBlock(files, 'aws_thing.two');
    expect(two.ok && text.slice(two.block.start, two.block.end)).toContain('a = 2');
  });
});

describe('policy statements inside jsonencode', () => {
  it('reads the Asylum, Manor and lab policies by statement index', () => {
    for (const [house, address, count] of [
      ['asylum', 'aws_iam_role_policy.fn_escalate', 2],
      ['manor', 'aws_iam_role_policy.web_s3', 1],
      ['possessed-lab', 'aws_iam_role_policy.agent_tools', 1],
    ] as const) {
      const l = loadHouse(house);
      const found = locateResourceBlock([l.tf], address);
      if (!found.ok) throw new Error(`${address}: ${found.reason}`);
      const policy = locatePolicy(found.parsed, found.block, 'policy');
      expect(policy?.statements, `${house} ${address}`).toHaveLength(count);
    }
    const l = loadHouse('asylum');
    // the three Asylum policies: the escalation policy, the admin policy and a trust policy
    const admin = locateResourceBlock([l.tf], 'aws_iam_role_policy.admin');
    if (!admin.ok) throw new Error('admin policy not found');
    const adminStatements = locatePolicy(admin.parsed, admin.block, 'policy')?.statements ?? [];
    expect(adminStatements).toHaveLength(1);
    expect(fieldStrings(adminStatements[0] as never, 'Action')).toEqual(['*']);
    const role = locateResourceBlock([l.tf], 'aws_iam_role.fn');
    if (!role.ok) throw new Error('fn role not found');
    const trust = locatePolicy(role.parsed, role.block, 'assume_role_policy')?.statements ?? [];
    expect(fieldStrings(trust[0] as never, 'Action')).toEqual(['sts:AssumeRole']);
    const found = locateResourceBlock([l.tf], 'aws_iam_role_policy.fn_escalate');
    if (!found.ok) throw new Error('not found');
    const statements = locatePolicy(found.parsed, found.block, 'policy')?.statements ?? [];
    expect(fieldStrings(statements[0] as never, 'Action')).toEqual(['iam:PassRole']);
    expect(fieldStrings(statements[1] as never, 'Action')).toEqual(['lambda:CreateFunction', 'lambda:InvokeFunction']);
  });
});

describe('diff mode on the haunted houses', () => {
  const PASS_ROLE = 'identity:aws_iam_role.fn>identity:aws_iam_role.admin>pass-role';

  it('asylum demo fix: iam:PassRole on * becomes the fn role, as a diff against main.tf', () => {
    const ctx = ctxOf('asylum');
    const plan = proposeFixes(ctx, { kind: 'choke', key: PASS_ROLE });
    const proposal = plan.proposals[0];
    expect(proposal).toMatchObject({ generator: 'iam-scope-passrole', mode: 'diff', status: 'ready' });
    expect(proposal?.modeReason).toBeUndefined();
    expect(proposal?.text).toContain('--- a/asylum/main.tf\n+++ b/asylum/main.tf\n');
    const changed = proposal?.text.split('\n').filter((l) => /^[+-][^+-]/.test(l));
    expect(changed).toEqual(['-        Resource = "*"', '+        Resource = "arn:aws:iam::123456789012:role/asylum-fn-role"']);
  });

  it('the diff applies cleanly and gives the text the edit produced', () => {
    const ctx = ctxOf('asylum');
    const plan = proposeFixes(ctx, { kind: 'choke', key: PASS_ROLE });
    const patch = renderPatch(ctx, plan);
    expect(patch.diff?.text.startsWith('# Proposed fix for review. Do not apply to a live account without review.\n')).toBe(true);
    expect(patch.files).toHaveLength(1);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(file.before).toBe(ctx.sourceFiles[0]?.text);
    expect(patch.snippets).toBeNull();
  });

  it('a statement index that is off by one is refused, never edited', () => {
    const ctx = ctxOf('asylum');
    const plan = proposeFixes(ctx, { kind: 'choke', key: PASS_ROLE });
    const good = plan.proposals[0]?.textPlan as TextPlan[];
    expect(renderPlans(ctx, good).ok).toBe(true);
    const shifted = good.map((p) => (p.kind === 'policy-statement' ? { ...p, statementIndex: p.statementIndex + 1 } : p));
    expect(renderPlans(ctx, shifted)).toEqual({ ok: false, reason: 'not-editable' });
    const wrongField = good.map((p) => (p.kind === 'policy-statement' ? { ...p, replace: [{ from: 'arn:not-there', to: [{ literal: 'x' }] }] } : p));
    expect(renderPlans(ctx, wrongField)).toEqual({ ok: false, reason: 'not-editable' });
  });

  it('manor: the Resource wildcard becomes a list on several lines', () => {
    const ctx = ctxOf('manor');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read' });
    expect(plan.proposals[0]).toMatchObject({ mode: 'diff' });
    const patch = renderPatch(ctx, plan);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(file.after).toContain('      Resource = [\n        "arn:aws:s3:::manor-app-assets-example",\n        "arn:aws:s3:::manor-app-assets-example/*"\n      ]');
  });

  it('possessed lab: the customer bucket entries leave a list, the knowledge base stays once', () => {
    const ctx = ctxOf('possessed-lab');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'identity:aws_iam_role.agent_tools>data:aws_s3_bucket.customer_data>read' });
    expect(plan.proposals[0]).toMatchObject({ mode: 'diff', status: 'ready' });
    const patch = renderPatch(ctx, plan);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(file.after).toContain('"arn:aws:s3:::lab-support-kb-example",\n        "arn:aws:s3:::lab-support-kb-example/*"\n      ]');
    expect(file.after.match(/lab-support-kb-example"/g)).toHaveLength(2); // the bucket's own name plus the ARN, once each
    const block = locateResourceBlock([{ name: 'after.tf', text: file.after }], 'aws_iam_role_policy.agent_tools');
    const body = block.ok ? file.after.slice(block.block.start, block.block.end) : '';
    expect(body).not.toContain('customer-data');
    expect(file.before.slice(file.before.indexOf('"agent_tools"'))).toContain('possessed-lab-customer-data-example');
  });

  it('possessed lab: the sub condition is pinned in the trust policy', () => {
    const ctx = ctxOf('possessed-lab');
    const key = 'internet>identity:aws_iam_role.ci_deploy>assume';
    const id = proposeFixes(ctx, { kind: 'choke', key }).proposals[0]?.id as string;
    const values: ParameterValues = { [id]: { repo: 'example-org/example-repo', branch: 'main' } };
    const plan = proposeFixes(ctx, { kind: 'choke', key }, values);
    expect(plan.proposals[0]).toMatchObject({ mode: 'diff', status: 'ready' });
    const patch = renderPatch(ctx, plan);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(file.after).toContain('repo:example-org/example-repo:ref:refs/heads/main');
    expect(file.before).toContain('repo:*');
  });

  it('possessed lab: the API method authorization is set to AWS_IAM', () => {
    const ctx = ctxOf('possessed-lab');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'internet>entry:aws_api_gateway_rest_api.chat>invoke' });
    expect(plan.proposals[0]).toMatchObject({ generator: 'apigw-method-auth-iam', mode: 'diff' });
    const patch = renderPatch(ctx, plan);
    const changed = patch.diff?.text.split('\n').filter((l) => /^[+-][^+-]/.test(l));
    expect(changed).toEqual(['-  authorization = "NONE"', '+  authorization = "AWS_IAM"']);
  });

  it('the text and the patched model agree for every proposal of every house', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const ctx = ctxOf(house);
      const first: FixPlan = proposeFixes(ctx, { kind: 'fixSet' });
      // the one proposal that needs typed values: the CI role's repository and branch (the key's own example)
      const typed: ParameterValues = Object.fromEntries(first.proposals.filter((p) => p.generator === 'oidc-pin-sub').map((p) => [p.id, { repo: 'example-org/example-repo', branch: 'main' }]));
      const plan: FixPlan = proposeFixes(ctx, { kind: 'fixSet' }, typed);
      const patch = renderPatch(ctx, plan);
      for (const proposal of plan.proposals) expect(proposal.mode, `${house} ${proposal.generator}`).toBe('diff');
      for (const file of patch.files) {
        expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
      }
      // every policy the patch touches reads the same entries in the new text as in the patched model
      for (const plan1 of plan.proposals.flatMap((p) => p.textPlan)) {
        if (plan1.kind !== 'policy-statement') continue;
        const after = patch.files.find((f) => f.after !== f.before)?.after ?? '';
        const found = locateResourceBlock([{ name: 'after.tf', text: after }], plan1.address);
        if (!found.ok) throw new Error(`${plan1.address}: ${found.reason}`);
        const statement = locatePolicy(found.parsed, found.block, plan1.attribute)?.statements[plan1.statementIndex];
        if (plan1.field === 'Resource') {
          const modelled = policyOf(patch.patched, plan1.address).Statement[plan1.statementIndex]?.Resource;
          expect([...(fieldStrings(statement as never, 'Resource') ?? [])].sort()).toEqual([...(Array.isArray(modelled) ? modelled : [modelled])].sort());
        }
      }
    }
  });

  it('without .tf files every proposal is a snippet with the label and the reason', () => {
    const l = loadHouse('asylum');
    const ctx = contextFromRaw(l.raw, l, l.requiredAccess);
    const plan = proposeFixes(ctx, { kind: 'choke', key: PASS_ROLE });
    const proposal = plan.proposals[0];
    expect(proposal).toMatchObject({ mode: 'snippet', modeReason: 'not-found' });
    expect(proposal?.text).toContain('apply this to aws_iam_role_policy.fn_escalate in your Terraform');
    expect(proposal?.text).toContain('arn:aws:iam::123456789012:role/asylum-fn-role');
    const patch = renderPatch(ctx, plan);
    expect(patch.diff).toBeNull();
    expect(patch.snippets?.name).toBe('remediation.txt');
  });

  it('a proposal that needs a value is a snippet with the placeholder', () => {
    const ctx = ctxOf('possessed-lab');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'internet>identity:aws_iam_role.ci_deploy>assume' });
    expect(plan.proposals[0]).toMatchObject({ mode: 'snippet', modeReason: 'no-value', status: 'needs-parameters' });
    expect(plan.proposals[0]?.text).toContain('<REPO_OWNER>/<REPO_NAME>');
  });

  it('the plan digest follows the patch text', () => {
    const ctx = ctxOf('possessed-lab');
    const key = 'internet>identity:aws_iam_role.ci_deploy>assume';
    const id = proposeFixes(ctx, { kind: 'choke', key }).proposals[0]?.id as string;
    const a = proposeFixes(ctx, { kind: 'choke', key }, { [id]: { repo: 'example-org/one', branch: 'main' } });
    const b = proposeFixes(ctx, { kind: 'choke', key }, { [id]: { repo: 'example-org/two', branch: 'main' } });
    expect(a.digest).not.toBe(b.digest);
  });
});

describe('unified diff', () => {
  const diff = (before: string, after: string) => renderUnifiedDiff([{ name: 'f.tf', before, after }]);
  const apply = (before: string, after: string) => applyUnifiedDiff(before, diff(before, after), 'f.tf');
  const numbered = (n: number, change: Record<number, string> = {}): string => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${String(i + 1)}`).join('\n') + '\n';

  it('has no output when nothing changed', () => expect(diff('a\n', 'a\n')).toBe(''));

  it('uses 3 lines of context and merges close hunks, splits far ones', () => {
    const before = numbered(30);
    const near = numbered(30, { 10: 'changed 10', 14: 'changed 14' });
    expect(diff(before, near).match(/^@@/gm)).toHaveLength(1);
    const far = numbered(30, { 5: 'changed 5', 25: 'changed 25' });
    expect(diff(before, far).match(/^@@/gm)).toHaveLength(2);
    expect(apply(before, near)).toBe(near);
    expect(apply(before, far)).toBe(far);
  });

  it('applies for insertions, deletions and a change at the very start and end', () => {
    const before = numbered(12);
    for (const after of [numbered(12, { 1: 'first' }), numbered(12, { 12: 'last' }), before.replace('line 6\n', ''), before.replace('line 6\n', 'line 6\nextra\n'), 'only\n', numbered(0)]) {
      expect(apply(before, after)).toBe(after);
    }
  });

  it('keeps CRLF line endings and handles a missing final newline', () => {
    const before = 'a\r\nb\r\nc\r\n';
    const after = 'a\r\nB\r\nc\r\n';
    const d = diff(before, after);
    expect(d).toContain('-b\r\n+B\r\n');
    expect(applyUnifiedDiff(before, d, 'f.tf')).toBe(after);
    const noNewline = diff('a\nb', 'a\nc');
    expect(noNewline).toContain('\\ No newline at end of file');
    expect(applyUnifiedDiff('a\nb', noNewline, 'f.tf')).toBe('a\nc');
  });

  it('sorts files by name', () => {
    const text = renderUnifiedDiff([
      { name: 'b.tf', before: 'x\n', after: 'y\n' },
      { name: 'a.tf', before: 'x\n', after: 'y\n' },
    ]);
    expect(text.indexOf('a/a.tf')).toBeLessThan(text.indexOf('a/b.tf'));
  });
});

