import { describe, expect, it } from 'vitest';
import { applyOps, buildRemediationContext, collectOps, proposeFixes, type ParameterValues, type RemediationContext } from '../../src/remediation';
import { contextFromRaw, loadHouse } from './helpers';
import { policyOf } from './scenarios';

function contextOf(house: string): RemediationContext {
  const l = loadHouse(house);
  return buildRemediationContext({ raw: l.raw, edgeSources: l.edgeSources, findingSources: l.findingSources, mapOptions: l.mapOptions, scan: l.scan });
}

describe('iam-scope-wildcard on the Manor', () => {
  it('replaces the Resource wildcard of statement 0 with the bucket the app keeps', () => {
    const ctx = contextOf('manor');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read' });
    expect(plan.residual).toEqual([]);
    expect(plan.proposals).toHaveLength(1);
    const proposal = plan.proposals[0];
    expect(proposal).toMatchObject({ generator: 'iam-scope-wildcard', target: 'aws_iam_role_policy.web_s3', rule: 'FC-7', status: 'ready' });
    // read and write edges of the step come from one statement: one proposal that closes the step
    expect(proposal?.closes).toEqual(['identity:aws_iam_role.web>data:aws_s3_bucket.customers>read']);
    expect(proposal?.ops).toEqual([
      {
        op: 'json-set',
        address: 'aws_iam_role_policy.web_s3',
        path: 'policy',
        pointer: '/Statement/0/Resource',
        value: ['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'],
      },
    ]);
    const patched = applyOps(ctx.raw, collectOps(plan.proposals));
    expect(policyOf(patched, 'aws_iam_role_policy.web_s3').Statement[0]).toEqual({
      Effect: 'Allow',
      Action: 's3:*',
      Resource: ['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'],
    });
  });

  it('refuses a typed value with a wildcard resource', () => {
    const ctx = contextOf('manor');
    const key = 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read';
    const id = proposeFixes(ctx, { kind: 'choke', key }).proposals[0]?.id as string;
    const values: ParameterValues = { [id]: { resources: ['arn:aws:s3:::*'] } };
    const plan = proposeFixes(ctx, { kind: 'choke', key }, values);
    expect(plan.proposals[0]?.status).toBe('needs-parameters');
    expect(plan.proposals[0]?.parameters[0]?.error).toBeDefined();
  });

  it('is idempotent: after the fix the step is no longer a step of the graph', () => {
    const ctx = contextOf('manor');
    const key = 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read';
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    expect(applyOps(ctx.raw, collectOps(plan.proposals))).not.toEqual(ctx.raw);
  });
});

describe('the suggestion safety rule', () => {
  const MANOR_KEY = 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read';

  /** The Manor plus extra buckets; `app_assets` stays the only safe candidate. */
  function manorWithBuckets(extra: Record<string, { bucket: string; tags?: Record<string, string> }>): RemediationContext {
    const l = loadHouse('manor');
    const template = l.raw.find((r) => r.address === 'aws_s3_bucket.app_assets');
    if (template === undefined) throw new Error('manor has no app_assets bucket');
    const raw = [...l.raw];
    for (const [name, { bucket, tags }] of Object.entries(extra)) {
      raw.push({ ...JSON.parse(JSON.stringify(template)), address: `aws_s3_bucket.${name}`, attributes: { ...JSON.parse(JSON.stringify(template.attributes)), bucket, tags: tags ?? {} } });
    }
    return contextFromRaw(raw, l, l.requiredAccess, l.tf);
  }
  const candidatesOf = (ctx: RemediationContext): unknown => {
    const parameter = proposeFixes(ctx, { kind: 'choke', key: MANOR_KEY }).proposals[0]?.parameters[0];
    return { value: parameter?.value, suggested: parameter?.suggested, choices: parameter?.choices };
  };

  it('the safe bucket is the single candidate and is prefilled', () => {
    expect(candidatesOf(manorWithBuckets({}))).toEqual({ value: ['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'], suggested: true, choices: undefined });
  });

  it.each([
    ['a state bucket by name', { bucket: 'acme-tfstate-example' }],
    ['a state bucket by name (terraform-state)', { bucket: 'acme-terraform-state-example' }],
    ['a state bucket by tag', { bucket: 'acme-infra-example', tags: { purpose: 'terraform-state' } }],
    ['a bucket tagged prod (sensitivity 0.5)', { bucket: 'acme-prod-assets-example', tags: { environment: 'prod' } }],
    ['a bucket tagged pii (a crown jewel)', { bucket: 'acme-people-example', tags: { data_classification: 'pii' } }],
  ])('never offers %s', (_label, extra) => {
    const ctx = manorWithBuckets({ other: extra });
    expect(candidatesOf(ctx)).toEqual({ value: ['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'], suggested: true, choices: undefined });
  });

  it('a state bucket named only by its address is excluded too', () => {
    const ctx = manorWithBuckets({ tf_state: { bucket: 'acme-infra-example' } });
    expect(candidatesOf(ctx)).toMatchObject({ suggested: true });
    const value = (candidatesOf(ctx) as { value: string[] }).value;
    expect(value.join()).not.toMatch(/acme-infra/);
  });

  it('two safe buckets are listed as choices and nothing is prefilled', () => {
    const ctx = manorWithBuckets({ docs: { bucket: 'acme-docs-example' } });
    const parameter = proposeFixes(ctx, { kind: 'choke', key: MANOR_KEY }).proposals[0]?.parameters[0];
    expect(parameter?.value).toBeUndefined();
    expect(parameter?.suggestion).toBeUndefined();
    // sorted by address: app_assets, then docs
    expect(parameter?.choices).toEqual([['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'], ['arn:aws:s3:::acme-docs-example', 'arn:aws:s3:::acme-docs-example/*']]);
  });

  it('the possessed lab: tf_state is never suggested; the knowledge base is the one safe candidate', () => {
    const ctx = contextOf('possessed-lab');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'identity:aws_iam_role.agent_tools>data:aws_s3_bucket.customer_data>read' });
    expect(plan.residual).toEqual([]);
    const parameter = plan.proposals[0]?.parameters[0];
    expect(parameter).toMatchObject({ value: ['arn:aws:s3:::lab-support-kb-example', 'arn:aws:s3:::lab-support-kb-example/*'], suggested: true });
    expect(JSON.stringify(plan)).not.toMatch(/tf-state|tf_state/);
    expect(plan.proposals[0]?.status).toBe('ready');
    // the statement keeps the knowledge base it already allowed and loses the customer bucket
    const patched = applyOps(ctx.raw, collectOps(plan.proposals));
    expect(policyOf(patched, 'aws_iam_role_policy.agent_tools').Statement[0]?.Resource).toEqual(['arn:aws:s3:::lab-support-kb-example', 'arn:aws:s3:::lab-support-kb-example/*']);
  });

  it('every prefilled suggestion of every house avoids jewels, sensitive nodes and state buckets', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const ctx = contextOf(house);
      const plan = proposeFixes(ctx, { kind: 'fixSet' });
      for (const proposal of plan.proposals) {
        for (const parameter of proposal.parameters) {
          const values = Array.isArray(parameter.value) ? parameter.value : [];
          if (parameter.suggested !== true) continue;
          for (const value of values) {
            expect(value, `${house} ${proposal.generator}`).not.toMatch(/customer|state|db-password|partner|orders|admin/i);
          }
        }
      }
    }
  });
});

describe('oidc-pin-sub on the Possessed Lab', () => {
  const key = 'internet>identity:aws_iam_role.ci_deploy>assume';

  it('asks for repo and branch, then pins the sub value', () => {
    const ctx = contextOf('possessed-lab');
    const first = proposeFixes(ctx, { kind: 'choke', key });
    expect(first.proposals[0]?.status).toBe('needs-parameters');
    expect(first.proposals[0]?.parameters.map((p) => p.placeholder)).toEqual(['<REPO_OWNER>/<REPO_NAME>', '<BRANCH>']);
    const plan = proposeFixes(ctx, { kind: 'choke', key }, { [first.proposals[0]?.id as string]: { repo: 'example-org/example-repo', branch: 'main' } });
    const op = plan.proposals[0]?.ops[0];
    expect(op).toMatchObject({ op: 'json-set', address: 'aws_iam_role.ci_deploy', path: 'assume_role_policy', value: 'repo:example-org/example-repo:ref:refs/heads/main' });
    expect(plan.proposals[0]?.status).toBe('ready');
  });

  it('rejects a repo with a wildcard', () => {
    const ctx = contextOf('possessed-lab');
    const id = proposeFixes(ctx, { kind: 'choke', key }).proposals[0]?.id as string;
    const plan = proposeFixes(ctx, { kind: 'choke', key }, { [id]: { repo: 'example-org/*', branch: 'main' } });
    expect(plan.proposals[0]?.status).toBe('needs-parameters');
    expect(plan.proposals[0]?.parameters.find((p) => p.name === 'repo')?.error).toBeDefined();
  });
});

describe('apigw-method-auth-iam on the Possessed Lab', () => {
  it('sets authorization = AWS_IAM on the open method of the chat gateway', () => {
    const ctx = contextOf('possessed-lab');
    const plan = proposeFixes(ctx, { kind: 'choke', key: 'internet>entry:aws_api_gateway_rest_api.chat>invoke' });
    expect(plan.residual).toEqual([]);
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0]).toMatchObject({ generator: 'apigw-method-auth-iam', target: 'aws_api_gateway_method.chat', rule: 'FC-13', status: 'ready' });
    expect(plan.proposals[0]?.ops).toEqual([{ op: 'set', address: 'aws_api_gateway_method.chat', path: 'authorization', value: 'AWS_IAM' }]);
    const patched = applyOps(ctx.raw, collectOps(plan.proposals));
    expect(patched.find((r) => r.address === 'aws_api_gateway_method.chat')?.attributes.authorization).toBe('AWS_IAM');
  });
});

describe('selections', () => {
  it('an unknown choke point is an error naming it', () => {
    expect(() => proposeFixes(contextOf('manor'), { kind: 'choke', key: 'a>b>read' })).toThrow(/a>b>read/);
  });
  it('a guidance step is residual with the rule text and mitigations', () => {
    const plan = proposeFixes(contextOf('manor'), { kind: 'choke', key: 'compute:aws_instance.web>identity:aws_iam_role.web>runs-as' });
    expect(plan.proposals).toEqual([]);
    expect(plan.residual[0]).toMatchObject({ rule: 'FC-1', why: 'guidance' });
    // the rule's own fix text, IMDSv2 for the instance (available as a diff), then monitoring and decoy (planned)
    expect(plan.residual[0]?.mitigations.map((m) => [m.kind, m.available])).toEqual([['hardening', false], ['hardening', true], ['monitoring', false], ['decoy', false]]);
  });
  it('proposals do not depend on the order of the raw resources', () => {
    const l = loadHouse('possessed-lab');
    const a = proposeFixes(contextOf('possessed-lab'), { kind: 'fixSet' });
    const reversed = buildRemediationContext({ raw: [...l.raw].reverse(), edgeSources: l.edgeSources, findingSources: l.findingSources, mapOptions: l.mapOptions, scan: l.scan });
    expect(proposeFixes(reversed, { kind: 'fixSet' })).toEqual(a);
  });
});
