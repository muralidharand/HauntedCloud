import { describe, expect, it } from 'vitest';
import { edgeKey } from '../../src/index';
import { applyOps, approveFixes, proposeFixes, validateFixes, validationIsCurrent, type Op, type Selection } from '../../src/remediation';
import { asylumScenario, ADMIN_ARN, FN_ARN, policyOf, rescan, WORKER_ARN } from './scenarios';

const PASS_ROLE_STEP = 'identity:aws_iam_role.fn>identity:aws_iam_role.admin>pass-role';
const choke = (key: string): Selection => ({ kind: 'choke', key });

describe('iam-scope-passrole: the split keeps every other action as it was', () => {
  const merged = [
    { Effect: 'Allow', Action: ['iam:PassRole', 'lambda:CreateFunction'], Resource: '*' },
    { Effect: 'Allow', Action: ['lambda:InvokeFunction'], Resource: '*' },
  ];

  it('moves iam:PassRole into a new statement; lambda:CreateFunction keeps * (ops, patched model and re-scan)', () => {
    const { ctx, raw } = asylumScenario({ statements: merged, worker: true });
    const first = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    expect(first.residual).toEqual([]);
    const proposal = first.proposals[0];
    expect(proposal).toMatchObject({ generator: 'iam-scope-passrole', rule: 'FC-6' });
    // several non-admin roles (fn and worker): nothing is prefilled, the choices are listed
    expect(proposal?.parameters[0]?.suggestion).toBeUndefined();
    expect(proposal?.parameters[0]?.choices).toEqual([[FN_ARN], [WORKER_ARN]]);
    expect(proposal?.status).toBe('needs-parameters');

    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [proposal?.id as string]: { roleArns: [WORKER_ARN] } });
    expect(plan.proposals[0]?.status).toBe('ready');
    expect(plan.proposals[0]?.ops.map((o: Op) => o.op)).toEqual(['json-remove-item', 'json-add-statement']);

    // the patched model
    const { patched, result } = rescan(ctx, plan);
    const policy = policyOf(patched, 'aws_iam_role_policy.fn_escalate');
    expect(policy.Statement[0]).toEqual({ Effect: 'Allow', Action: ['lambda:CreateFunction'], Resource: '*' });
    expect(policy.Statement[1]).toEqual(merged[1]);
    expect(policy.Statement[2]).toEqual({ Effect: 'Allow', Action: ['iam:PassRole'], Resource: [WORKER_ARN] });
    expect(policyOf(raw, 'aws_iam_role_policy.fn_escalate').Statement[0]).toEqual(merged[0]); // the input is untouched

    // the re-scanned graph: the admin edge is gone; the worker edge needs lambda:CreateFunction on *, so it is still derived
    const keys = new Set(result.graph.edges.map((e) => edgeKey(e)));
    expect(keys.has('identity:aws_iam_role.fn|pass-role|identity:aws_iam_role.admin')).toBe(false);
    expect(keys.has('identity:aws_iam_role.fn|pass-role|identity:aws_iam_role.worker')).toBe(true);
    expect(ctx.scan.graph.edges.some((e) => edgeKey(e) === 'identity:aws_iam_role.fn|pass-role|identity:aws_iam_role.admin')).toBe(true);

    const validation = validateFixes(ctx, plan).combined;
    expect(validation.edges.removed).toContain('identity:aws_iam_role.fn|pass-role|identity:aws_iam_role.admin');
    expect(validation.reachability.newlyReachable).toEqual([]);
  });

  it('a statement with only iam:PassRole is edited in place', () => {
    const { ctx } = asylumScenario();
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    expect(plan.proposals[0]?.ops).toEqual([
      { op: 'json-set', address: 'aws_iam_role_policy.fn_escalate', path: 'policy', pointer: '/Statement/0/Resource', value: FN_ARN },
    ]);
    expect(plan.proposals[0]?.parameters[0]).toMatchObject({ value: [FN_ARN], suggested: true });
  });

  it('keeps the Condition of the original statement on the new one', () => {
    const condition = { StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } };
    const { ctx } = asylumScenario({ statements: [{ Effect: 'Allow', Action: ['iam:PassRole', 'lambda:CreateFunction'], Resource: '*', Condition: condition }], worker: true });
    const first = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [first.proposals[0]?.id as string]: { roleArns: [WORKER_ARN] } });
    const { patched } = rescan(ctx, plan);
    const policy = policyOf(patched, 'aws_iam_role_policy.fn_escalate');
    expect(policy.Statement[0]).toEqual({ Effect: 'Allow', Action: ['lambda:CreateFunction'], Resource: '*', Condition: condition });
    expect(policy.Statement.at(-1)).toEqual({ Effect: 'Allow', Action: ['iam:PassRole'], Resource: [WORKER_ARN], Condition: condition });
  });

  it('iam:* cannot be split: the step is residual (not-splittable)', () => {
    const { ctx } = asylumScenario({ statements: [{ Effect: 'Allow', Action: ['iam:*', 'lambda:CreateFunction'], Resource: '*' }] });
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    expect(plan.proposals).toEqual([]);
    expect(plan.residual[0]).toMatchObject({ key: PASS_ROLE_STEP, why: 'not-splittable', rule: 'FC-6' });
  });

  it('a statement with NotAction is residual (not-editable)', () => {
    const { ctx } = asylumScenario({ statements: [{ Effect: 'Allow', NotAction: ['s3:*'], Resource: '*' }] });
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    expect(plan.proposals).toEqual([]);
    expect(plan.residual).toHaveLength(1);
  });
});

describe('validation: flags, warnings and approval', () => {
  const exactAdmin = [
    { Effect: 'Allow', Action: 'iam:PassRole', Resource: ADMIN_ARN },
    { Effect: 'Allow', Action: ['lambda:CreateFunction', 'lambda:InvokeFunction'], Resource: '*' },
  ];

  it('opens-path: naming a role that reaches more makes nodes newly reachable; only an override approves it', () => {
    // The admin role is narrowed so that it no longer reaches the worker or the vault by itself.
    const adminStatements = [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: '*' }];
    const { ctx } = asylumScenario({ statements: exactAdmin, adminStatements, worker: true });
    const first = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [first.proposals[0]?.id as string]: { roleArns: [WORKER_ARN] } });
    const validation = validateFixes(ctx, plan).combined;
    expect(validation.flags).toEqual(['opens-path']);
    expect(validation.canApprove).toBe(false);
    expect(validation.reachability.newlyReachable).toEqual(expect.arrayContaining(['identity:aws_iam_role.worker', 'data:aws_s3_bucket.vault']));
    expect(validation.warnings).toContain('adds-edge');
    expect(validation.reachability.jewelsClosed).toEqual(expect.arrayContaining(['secret:aws_secretsmanager_secret.db_password']));

    expect(approveFixes(plan, validation)).toEqual({ approved: false, reason: 'flagged', flags: ['opens-path'] });
    expect(approveFixes(plan, validation, { override: true })).toEqual({ approved: true, overridden: true, overriddenFlags: ['opens-path'] });
  });

  it('breaks-required-access: the fix removes access the workload needs', () => {
    const { ctx } = asylumScenario({ requiredAccess: [{ from: 'identity:aws_iam_role.fn', to: 'identity:aws_iam_role.admin', kind: 'pass-role' }] });
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    const validation = validateFixes(ctx, plan).combined;
    expect(validation.flags).toEqual(['breaks-required-access']);
    expect(validation.requiredAccess.broken).toEqual([{ from: 'identity:aws_iam_role.fn', to: 'identity:aws_iam_role.admin', kind: 'pass-role' }]);
    expect(approveFixes(plan, validation, { override: true })).toMatchObject({ approved: true, overridden: true });
  });

  it('unresolved-parameters and invalid-patch can never be overridden', () => {
    const { ctx } = asylumScenario({ statements: [{ Effect: 'Allow', Action: ['iam:PassRole', 'lambda:CreateFunction'], Resource: '*' }], worker: true });
    const unresolved = proposeFixes(ctx, choke(PASS_ROLE_STEP)); // several roles: nothing prefilled
    const v1 = validateFixes(ctx, unresolved).combined;
    expect(v1.flags).toEqual(['unresolved-parameters']);
    expect(approveFixes(unresolved, v1, { override: true })).toMatchObject({ approved: false, reason: 'flagged' });

    const ready = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [unresolved.proposals[0]?.id as string]: { roleArns: [WORKER_ARN] } });
    const broken = { ...ready, proposals: ready.proposals.map((p) => ({ ...p, ops: [{ op: 'set', address: 'aws_nothing.here', path: 'x', value: 1 } as Op] })) };
    const v2 = validateFixes(ctx, broken).combined;
    expect(v2.flags).toEqual(['invalid-patch']);
    expect(v2.message).toMatch(/aws_nothing\.here/);
    expect(approveFixes(broken, { ...v2, planDigest: broken.digest }, { override: true })).toMatchObject({ approved: false });
  });

  it('the adds-edge warning does not block approval', () => {
    const { ctx } = asylumScenario();
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    const validation = { ...validateFixes(ctx, plan).combined, warnings: ['adds-edge' as const] };
    expect(validation.flags).toEqual([]);
    expect(approveFixes(plan, validation)).toEqual({ approved: true, overridden: false, overriddenFlags: [] });
  });

  it('a no-op patch changes nothing', () => {
    const { ctx } = asylumScenario();
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    const noop = { ...plan, proposals: plan.proposals.map((p) => ({ ...p, ops: [] })) };
    const v = validateFixes(ctx, noop).combined;
    expect(v.status).toBe('ok');
    expect(v.edges).toEqual({ removed: [], added: [] });
    expect(v.reachability.jewelsClosed).toEqual([]);
    expect(v.reachability.newlyReachable).toEqual([]);
    expect(v.exposedSensitivity.after).toBe(v.exposedSensitivity.before);
    expect(v.minCut.after).toBe(v.minCut.before);
  });

  it('validation is deterministic and leaves its inputs alone', () => {
    const { ctx, raw } = asylumScenario();
    const snapshot = JSON.stringify(raw);
    const plan = proposeFixes(ctx, choke(PASS_ROLE_STEP));
    expect(validateFixes(ctx, plan)).toEqual(validateFixes(ctx, plan));
    expect(JSON.stringify(raw)).toBe(snapshot);
    expect(JSON.stringify(ctx.raw)).toBe(snapshot);
  });

  it('approval needs a validation of the exact final plan', () => {
    const { ctx } = asylumScenario({ statements: [{ Effect: 'Allow', Action: ['iam:PassRole', 'lambda:CreateFunction'], Resource: '*' }], worker: true });
    const id = proposeFixes(ctx, choke(PASS_ROLE_STEP)).proposals[0]?.id as string;
    const planA = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [id]: { roleArns: [WORKER_ARN] } });
    const validationA = validateFixes(ctx, planA).combined;
    expect(validationIsCurrent(planA, validationA)).toBe(true);
    expect(approveFixes(planA, validationA)).toMatchObject({ approved: true });

    // the user edits a parameter: the old validation no longer covers the plan
    const planB = proposeFixes(ctx, choke(PASS_ROLE_STEP), { [id]: { roleArns: [FN_ARN] } });
    expect(planB.digest).not.toBe(planA.digest);
    expect(validationIsCurrent(planB, validationA)).toBe(false);
    expect(approveFixes(planB, validationA)).toEqual({ approved: false, reason: 'stale-validation', flags: [] });
    expect(approveFixes(planB, validationA, { override: true })).toMatchObject({ approved: false, reason: 'stale-validation' });

    // re-validated, it can be approved again
    const validationB = validateFixes(ctx, planB).combined;
    expect(approveFixes(planB, validationB)).toMatchObject({ approved: true });

    // an unchanged plan keeps its digest
    expect(proposeFixes(ctx, choke(PASS_ROLE_STEP), { [id]: { roleArns: [WORKER_ARN] } }).digest).toBe(planA.digest);
  });

  it('applyOps never mutates its input and ignores the order of ops', () => {
    const { ctx } = asylumScenario();
    const before = JSON.stringify(ctx.raw);
    const ops: Op[] = [
      { op: 'set', address: 'aws_lambda_function_url.api', path: 'authorization_type', value: 'AWS_IAM' },
      { op: 'json-set', address: 'aws_iam_role_policy.fn_escalate', path: 'policy', pointer: '/Statement/0/Resource', value: FN_ARN },
    ];
    expect(JSON.stringify(applyOps(ctx.raw, ops))).toBe(JSON.stringify(applyOps(ctx.raw, [...ops].reverse())));
    expect(JSON.stringify(ctx.raw)).toBe(before);
  });

  it('applyOps refuses ops that break the rules', () => {
    const { ctx } = asylumScenario();
    const bad = (op: Op) => () => applyOps(ctx.raw, [op]);
    const address = 'aws_iam_role_policy.fn_escalate';
    expect(bad({ op: 'json-set', address, path: 'policy', pointer: '/Statement/0', value: {} })).toThrow(/inside a statement/);
    expect(bad({ op: 'json-set', address, path: 'policy', pointer: '/Statement/0/Effect', value: 'Deny' })).toThrow(/Effect/);
    expect(bad({ op: 'set', address, path: 'policy', value: '{}' })).toThrow(/json ops/);
    expect(bad({ op: 'json-add-statement', address, path: 'policy', statement: { Effect: 'Allow', Action: '*', Resource: 'arn:aws:s3:::x' } })).toThrow(/never "\*"/);
    expect(bad({ op: 'json-add-statement', address, path: 'policy', statement: { Effect: 'Allow', Action: 's3:GetObject', Resource: '*' } })).toThrow(/never "\*"/);
    expect(bad({ op: 'json-add-statement', address, path: 'policy', statement: { Effect: 'Deny', Action: 's3:GetObject', Resource: 'arn:aws:s3:::x' } })).toThrow(/Allow/);
    expect(bad({ op: 'json-remove-item', address, path: 'policy', pointer: '/Statement/0/Action', value: 'iam:PassRole' })).toThrow(/single Action/);
    expect(bad({ op: 'add-resource', resource: { ...(ctx.raw[0] as object) } as never })).toThrow(/already exists/);
  });
});
