/**
 * decoy-secret (category `decoy`, .kiro/steering/decoys.md): a Secrets Manager secret with a tempting name and a
 * value generated at apply time (`aws_secretsmanager_random_password`, never a literal), readable by the holder
 * only, with its alert route (SNS topic and policy, EventBridge rule and target). It adds resources only and edits
 * no existing resource, trail included: a trail that does not record `GetSecretValue` makes the proposal rejected
 * (the proof in `decoys/propose.ts`), and a plan with no trail gets a minimal single-region management trail.
 *
 * A decoy generator is not a fix generator: it answers no FC rule, so it is not in `GENERATORS` and `proposeFixes`
 * never calls it. No Node-only APIs.
 */
import { buildAlertRoute } from '../../../decoys/alert-route';
import { jsonencodeExpr } from '../../../decoys/hcl';
import { allSecretNames, nameCollision, planAccount, planRegion, suggestSecretName, type Candidates } from '../../../decoys/names';
import { DECOY_TAGS, constAttr, partAddress, partToRaw, partToTextPlan, refAttr, tagsAttr, type Part } from '../../../decoys/parts';
import type { RawResource } from '../../../parsers/types';
import type { RemediationContext } from '../../context';
import type { ParameterSpec } from '../../parameters';
import type { Op, ParameterDecl, ParameterValue, TextPlan } from '../../types';
import type { GeneratorDescriptor, GeneratorDraft } from '../types';
import { TRAIL_BUCKET_PARAM } from '../visibility/trails';
export const DECOY_SECRET_ID = 'decoy-secret';
const NAME_PARAM: ParameterDecl = {
  name: 'name',
  label: 'Decoy secret name',
  description: 'A tempting name for the decoy secret (it must not match the name of a real secret).',
  placeholder: '<SECRET_NAME>',
  kind: 'secret-name',
  required: true,
};
const ACCOUNT_PARAM: ParameterDecl = {
  name: 'accountId',
  label: 'AWS account id',
  description: 'The 12-digit account id the decoy lives in. The engine never guesses it: a wrong id would leave the alarm dead.',
  placeholder: '<ACCOUNT_ID>',
  kind: 'account-id',
  required: true,
};
const REGION_PARAM: ParameterDecl = {
  name: 'region',
  label: 'AWS Region',
  description: 'The Region of the decoy, for example us-east-1. The engine never guesses it.',
  placeholder: '<REGION>',
  kind: 'region',
  required: true,
};
const EMAIL_PARAM: ParameterDecl = {
  name: 'alertEmail',
  label: 'Alert email (optional)',
  description: 'Subscribes this address to the alert topic. Without it the topic has no subscriber and nobody is told.',
  placeholder: '<ALERT_EMAIL>',
  kind: 'email',
  required: false,
};
export const decoySecretDescriptor: GeneratorDescriptor = {
  id: DECOY_SECRET_ID,
  rules: [],
  resourceTypes: ['aws_secretsmanager_secret', 'aws_secretsmanager_secret_version', 'aws_iam_role_policy', 'aws_sns_topic', 'aws_sns_topic_policy', 'aws_cloudwatch_event_rule', 'aws_cloudwatch_event_target', 'aws_sns_topic_subscription', 'aws_cloudtrail'],
  parameters: [NAME_PARAM, ACCOUNT_PARAM, REGION_PARAM, EMAIL_PARAM],
  hardening: false,
  category: 'decoy',
  change: 'Add a decoy secret with a generated value, readable by one identity, and an alarm for any read of it.',
};
/** Public descriptors of the decoy generators (no functions). */
export const DECOY_GENERATOR_DESCRIPTORS: readonly GeneratorDescriptor[] = [decoySecretDescriptor];
export interface DecoySecretInput {
  ctx: RemediationContext;
  /** The holder resource (an `aws_iam_role`). */
  holder: RawResource;
  /** The plan already lets the holder read a secret of this name (the holder policy is then omitted). */
  alreadyReadable: boolean;
}
/** The label of the decoy resources: `decoy_secret_<holder label>`, with `_2`, `_3` when taken. */
export function decoyLabel(ctx: RemediationContext, holder: RawResource): { label: string; short: string; holderLabel: string } {
  const holderLabel = (holder.address.split('.').pop() ?? 'holder').replace(/[^A-Za-z0-9_]/g, '_');
  let label = `decoy_secret_${holderLabel}`;
  for (let i = 2; ctx.resources.has(`aws_secretsmanager_secret.${label}`); i += 1) label = `decoy_secret_${holderLabel}_${String(i)}`;
  return { label, short: label.slice('decoy_'.length).replace(/_/g, '-'), holderLabel };
}
const withSuggestion = (decl: ParameterDecl, candidates: Candidates, note: string): ParameterSpec => ({
  ...decl,
  ...(candidates.value === undefined ? {} : { suggestion: { value: candidates.value, note } }),
  ...(candidates.choices.length > 1 ? { choices: candidates.choices } : {}),
});
/** The parameter specs, with the suggestions the plan allows. */
export function decoySecretParameters(input: Pick<DecoySecretInput, 'ctx'> & { hasTrail: boolean }): ParameterSpec[] {
  const { ctx } = input;
  const specs: ParameterSpec[] = [
    { ...NAME_PARAM, suggestion: { value: suggestSecretName(ctx.raw), note: 'confirm this value (derived from the names of the secrets in the plan)' } },
    withSuggestion(ACCOUNT_PARAM, planAccount(ctx.raw, ctx.mapOptions.accountId), 'confirm this value (the account id found in the ARNs of the plan)'),
    withSuggestion(REGION_PARAM, planRegion(ctx.raw), 'confirm this value (the provider region of the plan)'),
    EMAIL_PARAM,
  ];
  if (!input.hasTrail) specs.push(TRAIL_BUCKET_PARAM);
  return specs;
}
/** The existing secrets that collide with `name` (equal, or whose name starts with it). */
export const collidingSecret = (ctx: RemediationContext, name: string): string | undefined => nameCollision(name, allSecretNames(ctx.raw));
const policyDoc = (region: string, account: string, name: string): Record<string, unknown> => ({
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: `arn:aws:secretsmanager:${region}:${account}:secret:${name}-*` }],
});
/** The parts of the decoy for these values (pure). */
export function decoySecretParts(input: DecoySecretInput, values: Readonly<Record<string, ParameterValue>>, hasTrail: boolean): Part[] {
  const { ctx, holder } = input;
  const { label, short, holderLabel } = decoyLabel(ctx, holder);
  const name = String(values.name);
  const account = String(values.accountId);
  const region = String(values.region);
  const email = typeof values.alertEmail === 'string' && values.alertEmail !== EMAIL_PARAM.placeholder ? values.alertEmail : undefined;
  const secretAddress = `aws_secretsmanager_secret.${label}`;
  const dataAddress = `data.aws_secretsmanager_random_password.${label}`;
  const parts: Part[] = [
    { block: 'data', awsType: 'aws_secretsmanager_random_password', label, attrs: [constAttr('password_length', 32)] },
    { block: 'resource', awsType: 'aws_secretsmanager_secret', label, attrs: [constAttr('name', name), tagsAttr()] },
    {
      block: 'resource',
      awsType: 'aws_secretsmanager_secret_version',
      label,
      attrs: [
        refAttr('secret_id', secretAddress, `${secretAddress}.id`),
        // The generated value never appears: the model carries the redaction sentinel a real plan has.
        { name: 'secret_string', model: { redacted: true, ref: dataAddress }, hcl: { ref: `${dataAddress}.random_password` } },
      ],
    },
  ];
  if (!input.alreadyReadable) {
    const doc = policyDoc(region, account, name);
    parts.push({
      block: 'resource',
      awsType: 'aws_iam_role_policy',
      label,
      attrs: [
        constAttr('name', `decoy-secret-${holderLabel}`),
        refAttr('role', holder.address, `${holder.address}.id`),
        { name: 'policy', model: JSON.stringify(doc), hcl: { ref: jsonencodeExpr(doc) } },
      ],
    });
  }
  parts.push(...buildAlertRoute({ kind: DECOY_SECRET_ID, label, short, name, account, region, ...(email === undefined ? {} : { email }) }));
  if (!hasTrail) {
    parts.push({
      block: 'resource',
      awsType: 'aws_cloudtrail',
      label: `${label}_trail`,
      attrs: [
        constAttr('name', `decoy-${short}-trail`),
        constAttr('s3_bucket_name', String(values[TRAIL_BUCKET_PARAM.name])),
        constAttr('is_multi_region_trail', false),
        constAttr('include_global_service_events', false),
        tagsAttr(),
      ],
    });
  }
  return parts;
}
/** The draft of the decoy secret proposal; `site` is the edit site (never the parameter values). */
export function decoySecretDraft(input: DecoySecretInput, hasTrail: boolean): GeneratorDraft {
  const { ctx, holder } = input;
  return {
    site: [DECOY_SECRET_ID, holder.address, 'secret'],
    target: holder.address,
    rule: 'decoy',
    parameters: decoySecretParameters({ ctx, hasTrail }),
    build(values) {
      const parts = decoySecretParts(input, values, hasTrail);
      const anchor = { source: holder.source, ...(holder.providerRegion === undefined ? {} : { providerRegion: holder.providerRegion }), ...(holder.providerVersion === undefined ? {} : { providerVersion: holder.providerVersion }) };
      const ops: Op[] = [];
      for (const part of parts) {
        const resource = partToRaw(part, anchor);
        if (resource !== undefined) ops.push({ op: 'add-resource', resource });
      }
      // Every block is written right after the holder's block, so each new block lands above the one before it:
      // listing them in reverse makes the file read data source, secret, version, policy, alarm.
      const textPlan: TextPlan[] = parts.map((part) => partToTextPlan(part, holder.address)).reverse();
      const secret = parts.find((p) => p.awsType === 'aws_secretsmanager_secret');
      const secretAddress = secret === undefined ? '' : partAddress(secret);
      return {
        ops,
        textPlan,
        summary: `Add the decoy secret ${secretAddress} named "${String(values.name)}" (value generated at apply time), readable by ${holder.address} only, with an alarm for any read of it. Tagged ${Object.keys(DECOY_TAGS).join(', ')} = "true".`,
      };
    },
  };
}
/** The address of the decoy secret resource the draft adds (for the proof). */
export function decoySecretAddress(ctx: RemediationContext, holder: RawResource): string {
  return `aws_secretsmanager_secret.${decoyLabel(ctx, holder).label}`;
}
