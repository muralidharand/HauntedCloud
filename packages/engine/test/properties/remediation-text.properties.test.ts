import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { proposeFixes, renderPatch } from '../../src/remediation';
import { locateResourceBlock } from '../../src/remediation/text/hcl-block';
import { fieldStrings, locatePolicy } from '../../src/remediation/text/policy-edit';
import { applyUnifiedDiff } from '../remediation/diff-applier';
import { contextFromRaw, loadHouse } from '../remediation/helpers';

const NUM_RUNS = 100;
const SEED = Number(process.env.FC_SEED ?? Date.now() % 2_000_000_000);
const run = { numRuns: NUM_RUNS, seed: SEED };
console.info(`remediation text properties: seed ${String(SEED)}`);

/**
 * Property (remediation-loop, Requirement 9.1): the block locator and the policy statement editor give the same
 * result whatever noise surrounds the statement: comment lines with braces, extra attributes holding braces in
 * strings, blank lines and CRLF line endings. The edit always lands on the same statement and the diff applies.
 */
const NOISE = [
  '# } closing brace in a comment',
  '// { opening brace in a comment',
  '/* } { */',
  '',
  '  # ${interpolation} in a comment',
];
const arbNoise = fc.array(fc.tuple(fc.nat(), fc.constantFrom(...NOISE)), { maxLength: 12 });
const arbAttribute = fc.constantFrom('  note_a = "} {"', '  note_b = "${var.x != "}" ? "{" : "y"}"', '  note_c = ["}", "{"]');

const KEY = 'identity:aws_iam_role.fn>identity:aws_iam_role.admin>pass-role';
const ARN = 'arn:aws:iam::123456789012:role/asylum-fn-role';

describe('policy statement editing under noise (remediation.md property 16, diff applies)', () => {
  const base = loadHouse('asylum');

  it('the same statement is edited and the diff applies, with comments, strings with braces and CRLF', () => {
    fc.assert(
      fc.property(arbNoise, fc.array(arbAttribute, { maxLength: 3 }), fc.boolean(), (noise, attributes, crlf) => {
        const found = locateResourceBlock([base.tf], 'aws_iam_role_policy.fn_escalate');
        if (!found.ok) throw new Error('block not found');
        const lines = base.tf.text.split('\n');
        const first = found.block.startLine - 1; // index of the `resource` line
        const last = found.block.endLine - 1;
        // noise goes on its own line anywhere inside the block (comments), attributes after the `name` line
        const inside = lines.slice(first + 1, last);
        for (const [position, text] of noise) inside.splice(position % (inside.length + 1), 0, text);
        const nameLine = inside.findIndex((l) => l.trim().startsWith('name'));
        inside.splice(nameLine + 1, 0, ...attributes);
        lines.splice(first + 1, last - first - 1, ...inside);
        let text = lines.join('\n');
        if (crlf) text = text.replace(/\n/g, '\r\n');

        const ctx = contextFromRaw(base.raw, base, base.requiredAccess, { name: base.tf.name, text });
        const plan = proposeFixes(ctx, { kind: 'choke', key: KEY });
        const proposal = plan.proposals[0];
        expect(proposal?.mode).toBe('diff');
        const patch = renderPatch(ctx, plan);
        const file = patch.files[0] as { name: string; before: string; after: string };
        expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);

        const after = locateResourceBlock([{ name: 'after.tf', text: file.after }], 'aws_iam_role_policy.fn_escalate');
        if (!after.ok) throw new Error('block lost');
        const statements = locatePolicy(after.parsed, after.block, 'policy')?.statements ?? [];
        expect(fieldStrings(statements[0] as never, 'Resource')).toEqual([ARN]); // the PassRole statement
        expect(fieldStrings(statements[1] as never, 'Resource')).toEqual(['*']); // the other statement is untouched
        // nothing outside the block changed
        const before = locateResourceBlock([{ name: 'before.tf', text: file.before }], 'aws_iam_role_policy.fn_escalate');
        if (!before.ok) throw new Error('block lost');
        expect(file.after.slice(0, before.block.start)).toBe(file.before.slice(0, before.block.start));
        expect(file.after.endsWith(file.before.slice(before.block.end))).toBe(true);
      }),
      run,
    );
  });
});
