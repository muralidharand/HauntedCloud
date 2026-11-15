import { scan } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import type { RawResource } from '../../src/parsers/types';
import { applyOps, collectOps, type FixPlan, type RemediationContext } from '../../src/remediation';
import { contextFromRaw, loadHouse, type LoadedHouse } from './helpers';

export const ADMIN_ARN = 'arn:aws:iam::123456789012:role/asylum-admin-role';
export const FN_ARN = 'arn:aws:iam::123456789012:role/asylum-fn-role';
export const WORKER_ARN = 'arn:aws:iam::123456789012:role/asylum-worker-role';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export interface Scenario {
  loaded: LoadedHouse;
  raw: RawResource[];
  ctx: RemediationContext;
}

export const policyOf = (raw: readonly RawResource[], address: string): { Version: string; Statement: Array<Record<string, unknown>> } => {
  const found = raw.find((r) => r.address === address);
  return JSON.parse(String(found?.attributes.policy)) as { Version: string; Statement: Array<Record<string, unknown>> };
};

/**
 * The Asylum with a changed `fn_escalate` policy and, optionally, a second non-admin role `worker` (it trusts Lambda and may
 * read a pii-tagged bucket `vault`). Built from the committed plan; nothing is written back.
 */
export function asylumScenario(
  options: { statements?: Array<Record<string, unknown>>; adminStatements?: Array<Record<string, unknown>>; worker?: boolean; requiredAccess?: Array<{ from: string; to: string; kind: 'pass-role' }> } = {},
): Scenario {
  const loaded = loadHouse('asylum');
  const raw = clone(loaded.raw);
  const fnPolicy = raw.find((r) => r.address === 'aws_iam_role_policy.fn_escalate') as RawResource;
  if (options.statements !== undefined) fnPolicy.attributes.policy = JSON.stringify({ Version: '2012-10-17', Statement: options.statements });
  if (options.adminStatements !== undefined) {
    const adminPolicy = raw.find((r) => r.address === 'aws_iam_role_policy.admin') as RawResource;
    adminPolicy.attributes.policy = JSON.stringify({ Version: '2012-10-17', Statement: options.adminStatements });
  }

  if (options.worker === true) {
    const fnRole = raw.find((r) => r.address === 'aws_iam_role.fn') as RawResource;
    raw.push({ ...clone(fnRole), address: 'aws_iam_role.worker', attributes: { ...clone(fnRole.attributes), name: 'asylum-worker-role' } });
    const manor = loadHouse('manor');
    const bucket = clone(manor.raw.find((r) => r.address === 'aws_s3_bucket.customers') as RawResource);
    raw.push({ ...bucket, address: 'aws_s3_bucket.vault', attributes: { ...bucket.attributes, bucket: 'asylum-vault-example' } });
    raw.push({
      ...clone(fnPolicy),
      address: 'aws_iam_role_policy.worker_vault',
      attributes: { name: 'asylum-worker-vault', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: '*' }] }) },
      refs: { role: ['aws_iam_role.worker'] },
    });
  }
  const ctx = contextFromRaw(raw, loaded, options.requiredAccess ?? [], loaded.tf);
  return { loaded, raw, ctx };
}

/** Re-scan the patched model of a plan (what `validateFixes` does), to look at the graph itself. */
export function rescan(ctx: RemediationContext, plan: FixPlan) {
  const patched = applyOps(ctx.raw, collectOps(plan.proposals));
  const mapped = mapAndLink(patched, ctx.mapOptions);
  return { patched, result: scan({ resources: mapped.resources, ...ctx.scanInput }) };
}
