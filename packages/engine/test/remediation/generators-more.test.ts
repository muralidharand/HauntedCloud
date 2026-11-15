import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIX_RULES } from '../../src/analysis/fix-cost';
import { scan } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import type { RawResource } from '../../src/parsers/types';
import { applyOps, collectOps, FIX_GENERATORS, GUIDANCE_RULES, proposeFixes, renderPatch, validateFixes, type ParameterValues, type RemediationContext } from '../../src/remediation';
import { applyUnifiedDiff } from './diff-applier';
import { contextFromRaw, loadHouse } from './helpers';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const changed = (diff: string): string[] => diff.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l));
const ctxOf = (house: string, change?: (raw: RawResource[]) => void): RemediationContext => {
  const l = loadHouse(house);
  const raw = clone(l.raw);
  change?.(raw);
  return contextFromRaw(raw, l, l.requiredAccess, l.tf);
};
const find = (raw: RawResource[], address: string): RawResource => raw.find((r) => r.address === address) as RawResource;

describe('generator coverage', () => {
  it('every fix cost rule is answered by a generator or is guidance, and never both', () => {
    const answered = new Set(FIX_GENERATORS.flatMap((g) => g.rules));
    for (const rule of FIX_RULES) {
      const generated = answered.has(rule.id);
      const guidance = GUIDANCE_RULES.includes(rule.id);
      expect(generated || guidance, `${rule.id} has neither a generator nor a guidance entry`).toBe(true);
      expect(generated && guidance, `${rule.id} is both generated and guidance`).toBe(false);
    }
    for (const id of [...answered, ...GUIDANCE_RULES]) expect(FIX_RULES.map((r) => r.id), id).toContain(id);
  });

  it('the generator table of remediation.md equals the descriptors in code', () => {
    const steering = readFileSync(fileURLToPath(new URL('../../../../.kiro/steering/remediation.md', import.meta.url)), 'utf8');
    const start = steering.indexOf('| Generator id |');
    expect(start).toBeGreaterThan(0);
    const rows = steering
      .slice(start)
      .split('\n')
      .filter((l) => l.startsWith('|'))
      .slice(2) // header and separator
      .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
    const table = new Map<string, { rules: string[]; types: string[] }>();
    let previousTypes: string[] = [];
    for (const [idCell, answers, types] of rows) {
      const id = (idCell ?? '').replace(/`/g, '');
      const found = [...(types ?? '').matchAll(/`(aws_[a-z0-9_]+)`/g)].map((m) => m[1] as string);
      const typeList = found.length > 0 ? found : previousTypes; // "same as above"
      previousTypes = typeList;
      table.set(id, { rules: [...(answers ?? '').matchAll(/FC-\d+/g)].map((m) => m[0]), types: typeList });
    }
    expect([...table.keys()].sort()).toEqual(FIX_GENERATORS.map((g) => g.id).sort());
    for (const g of FIX_GENERATORS) {
      const row = table.get(g.id);
      expect(row?.rules.sort(), `${g.id} rules`).toEqual([...g.rules].sort());
      expect(row?.types.sort(), `${g.id} resource types`).toEqual([...g.resourceTypes].sort());
    }
  });
});

describe('lambda-url-auth-iam on the Asylum', () => {
  const key = 'internet>entry:aws_lambda_function_url.api>invoke';
  it('sets authorization_type to AWS_IAM as a diff, closes both routes and breaks nothing', () => {
    const ctx = ctxOf('asylum');
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    expect(plan.residual).toEqual([]);
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0]).toMatchObject({ generator: 'lambda-url-auth-iam', rule: 'FC-13', mode: 'diff', status: 'ready' });
    const patch = renderPatch(ctx, plan);
    expect(changed(patch.diff?.text ?? '')).toEqual(['-  authorization_type = "NONE"', '+  authorization_type = "AWS_IAM"']);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    const v = validateFixes(ctx, plan).combined;
    expect(v.flags).toEqual([]);
    expect(v.reachability.jewelsAfter).toEqual([]);
    expect(v.edges.removed).toContain('internet|invoke|entry:aws_lambda_function_url.api');
  });
  it('does nothing when the URL already needs authentication', () => {
    const ctx = ctxOf('asylum', (raw) => {
      find(raw, 'aws_lambda_function_url.api').attributes.authorization_type = 'AWS_IAM';
    });
    expect(ctx.edgeSources.get('internet|invoke|aws_lambda_function_url.api')).toBeUndefined();
  });
});

describe('sg-restrict-cidr on the Manor', () => {
  const key = 'internet>compute:aws_instance.web>network';
  const OFFICE = '203.0.113.0/24';

  it('one proposal per world-open rule; they ask for a range and refuse the world', () => {
    const ctx = ctxOf('manor');
    const first = proposeFixes(ctx, { kind: 'choke', key });
    expect(first.residual).toEqual([]);
    expect(first.proposals).toHaveLength(2);
    expect(first.proposals.map((p) => p.status)).toEqual(['needs-parameters', 'needs-parameters']);
    expect(first.proposals[0]?.parameters[0]).toMatchObject({ placeholder: '<OFFICE_CIDR>', kind: 'cidr', family: 4 });
    const bad = proposeFixes(ctx, { kind: 'choke', key }, { [first.proposals[0]?.id as string]: { cidr: '0.0.0.0/0' } });
    expect(bad.proposals.find((p) => p.id === first.proposals[0]?.id)?.parameters[0]?.error).toBeDefined();
  });

  it('with a range for both rules: two diffs against main.tf, the edge goes away, nothing else changes', () => {
    const ctx = ctxOf('manor');
    const first = proposeFixes(ctx, { kind: 'choke', key });
    const values: ParameterValues = Object.fromEntries(first.proposals.map((p) => [p.id, { cidr: OFFICE }]));
    const plan = proposeFixes(ctx, { kind: 'choke', key }, values);
    expect(plan.proposals.map((p) => p.mode)).toEqual(['diff', 'diff']);
    const patch = renderPatch(ctx, plan);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(changed(patch.diff?.text ?? '').sort()).toEqual(
      ['-    cidr_blocks = ["0.0.0.0/0"]', '-    cidr_blocks = ["0.0.0.0/0"]', `+    cidr_blocks = ["${OFFICE}"]`, `+    cidr_blocks = ["${OFFICE}"]`].sort(),
    );
    // the egress rule (also 0.0.0.0/0) is not touched
    expect(file.after.match(/0\.0\.0\.0\/0/g)).toHaveLength(1);
    const v = validateFixes(ctx, plan).combined;
    expect(v.flags).toEqual([]);
    expect(v.edges.removed).toContain('internet|network|compute:aws_instance.web');
    expect(v.reachability.jewelsAfter).toEqual([]);
  });

  it('only one of the two rules fixed: the route stays open', () => {
    const ctx = ctxOf('manor');
    const first = proposeFixes(ctx, { kind: 'choke', key });
    const plan = proposeFixes(ctx, { kind: 'choke', key }, { [first.proposals[0]?.id as string]: { cidr: OFFICE } });
    expect(plan.proposals.some((p) => p.status === 'needs-parameters')).toBe(true);
    expect(validateFixes(ctx, plan).combined.flags).toEqual(['unresolved-parameters']);
  });

  it('an IPv6 world-open entry asks for an IPv6 range', () => {
    const ctx = ctxOf('manor', (raw) => {
      const ingress = find(raw, 'aws_security_group.web').attributes.ingress as Array<Record<string, unknown>>;
      (ingress[1] as Record<string, unknown>).ipv6_cidr_blocks = ['::/0'];
    });
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    const v6 = plan.proposals.filter((p) => p.parameters[0]?.family === 6);
    expect(v6).toHaveLength(1);
    expect(v6[0]?.parameters[0]?.placeholder).toBe('<OFFICE_IPV6_CIDR>');
    const rejected = proposeFixes(ctx, { kind: 'choke', key }, { [v6[0]?.id as string]: { cidr: '10.0.0.0/8' } });
    expect(rejected.proposals.find((p) => p.id === v6[0]?.id)?.parameters[0]?.error).toMatch(/IPv6/);
  });

  it('a standalone rule resource is edited too (ops; no text for a rule that is not in main.tf)', () => {
    const ctx = ctxOf('manor', (raw) => {
      const sg = find(raw, 'aws_security_group.web');
      sg.attributes.ingress = [];
      raw.push({
        address: 'aws_vpc_security_group_ingress_rule.ssh',
        awsType: 'aws_vpc_security_group_ingress_rule',
        attributes: { cidr_ipv4: '0.0.0.0/0', from_port: 22, to_port: 22, ip_protocol: 'tcp' },
        refs: { security_group_id: ['aws_security_group.web'] },
        source: sg.source,
      });
    });
    const first = proposeFixes(ctx, { kind: 'choke', key });
    expect(first.proposals).toHaveLength(1);
    expect(first.proposals[0]).toMatchObject({ target: 'aws_vpc_security_group_ingress_rule.ssh', mode: 'snippet' });
    const plan = proposeFixes(ctx, { kind: 'choke', key }, { [first.proposals[0]?.id as string]: { cidr: OFFICE } });
    expect(plan.proposals[0]?.ops).toEqual([{ op: 'set', address: 'aws_vpc_security_group_ingress_rule.ssh', path: 'cidr_ipv4', value: OFFICE }]);
    expect(validateFixes(ctx, plan).combined.edges.removed).toContain('internet|network|compute:aws_instance.web');
  });
});

describe('s3-public-access-block', () => {
  // Make the Manor's assets bucket public by ACL and sensitive, so the internet reaches a crown jewel directly.
  const makePublic = (raw: RawResource[]): void => {
    const bucket = find(raw, 'aws_s3_bucket.app_assets');
    bucket.attributes.acl = 'public-read';
    bucket.attributes.tags = { data_classification: 'pii' };
  };
  const key = 'internet>data:aws_s3_bucket.app_assets>read';

  it('adds a public access block after the bucket and closes the route', () => {
    const ctx = ctxOf('manor', makePublic);
    expect(ctx.scan.attackPaths.some((p) => p.nodes.join('>').startsWith('internet>data:aws_s3_bucket.app_assets'))).toBe(true);
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    expect(plan.residual).toEqual([]);
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0]).toMatchObject({ generator: 's3-public-access-block', rule: 'FC-12', mode: 'diff', status: 'ready' });
    expect(plan.proposals[0]?.ops[0]).toMatchObject({ op: 'add-resource' });
    const patch = renderPatch(ctx, plan);
    const file = patch.files[0] as { name: string; before: string; after: string };
    expect(applyUnifiedDiff(file.before, patch.diff?.text ?? '', file.name)).toBe(file.after);
    expect(file.after).toContain('resource "aws_s3_bucket_public_access_block" "app_assets" {\n  bucket = aws_s3_bucket.app_assets.id\n  block_public_acls = true');
    expect(changed(patch.diff?.text ?? '').every((l) => l.startsWith('+'))).toBe(true);
    const v = validateFixes(ctx, plan).combined;
    expect(v.flags).toEqual([]);
    expect(v.edges.removed).toContain('internet|read|data:aws_s3_bucket.app_assets');
  });

  it('turns on the flags of an existing block instead of adding another one', () => {
    const ctx = ctxOf('manor', (raw) => {
      makePublic(raw);
      raw.push({
        address: 'aws_s3_bucket_public_access_block.assets',
        awsType: 'aws_s3_bucket_public_access_block',
        attributes: { bucket: 'manor-app-assets-example', block_public_acls: false, block_public_policy: true, ignore_public_acls: false, restrict_public_buckets: true },
        refs: { bucket: ['aws_s3_bucket.app_assets'] },
        source: find(raw, 'aws_s3_bucket.app_assets').source,
      });
    });
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    expect(plan.proposals[0]?.ops).toEqual([
      { op: 'set', address: 'aws_s3_bucket_public_access_block.assets', path: 'block_public_acls', value: true },
      { op: 'set', address: 'aws_s3_bucket_public_access_block.assets', path: 'ignore_public_acls', value: true },
    ]);
    expect(validateFixes(ctx, plan).combined.edges.removed).toContain('internet|read|data:aws_s3_bucket.app_assets');
  });
});

describe('imdsv2-required (hardening)', () => {
  const key = 'compute:aws_instance.web>identity:aws_iam_role.web>runs-as';

  it('is offered as a mitigation of the residual runs-as step, with a diff, and closes nothing', () => {
    const ctx = ctxOf('manor');
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    expect(plan.proposals).toEqual([]);
    expect(plan.residual[0]).toMatchObject({ key, rule: 'FC-1', why: 'guidance' });
    expect(plan.hardening).toHaveLength(1);
    const hardening = plan.hardening[0];
    expect(hardening).toMatchObject({ generator: 'imdsv2-required', rule: 'hardening', mode: 'diff', status: 'ready' });
    expect(changed(hardening?.text ?? '')).toEqual(['-    http_tokens = "optional"', '+    http_tokens = "required"']);
    const mitigation = plan.residual[0]?.mitigations.find((m) => m.available);
    expect(mitigation).toMatchObject({ kind: 'hardening', ref: 'imdsv2-required', proposalId: hardening?.id });

    // it raises the weight of the runs-as edge (1 to 3) and removes no edge: the paths stay, with a lower score
    const patched = applyOps(ctx.raw, hardening?.ops ?? []);
    const after = scan({ resources: mapAndLink(patched, ctx.mapOptions).resources, ...ctx.scanInput });
    const edge = (r: typeof after) => r.graph.edges.find((e) => e.from === 'compute:aws_instance.web' && e.kind === 'runs-as');
    expect(edge(ctx.scan)?.weight).toBe(1);
    expect(edge(after)?.weight).toBe(3);
    expect(after.graph.edges.length).toBe(ctx.scan.graph.edges.length);
    expect(after.attackPaths).toHaveLength(ctx.scan.attackPaths.length);
  });

  it('is never part of the fix set or its ops', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const plan = proposeFixes(ctxOf(house), { kind: 'fixSet' });
      expect(plan.proposals.some((p) => p.generator === 'imdsv2-required')).toBe(false);
      expect(collectOps(plan.proposals).some((o) => o.op === 'set' && o.path.includes('metadata_options'))).toBe(false);
    }
  });

  it('does nothing for an instance that already requires IMDSv2', () => {
    const ctx = ctxOf('manor', (raw) => {
      (find(raw, 'aws_instance.web').attributes.metadata_options as Array<Record<string, unknown>>)[0]!.http_tokens = 'required';
    });
    expect(proposeFixes(ctx, { kind: 'choke', key }).hardening).toEqual([]);
  });
});
