/**
 * proposeDecoys (.kiro/steering/decoys.md, "Placement" and "Proposal status"): for one residual step or chosen
 * choke point, find the holder on the top path, build the decoy as a proposal through the remediation framework,
 * prove it with stage 1, and report both metrics before and after for every listed path through the holder.
 *
 * Order of checks (first failing wins): no holder, name collision, provider version, needs parameters, the trap rule
 * (touch step not recorded), the alarm (not wired). A rejected suggestion has no ops and no text plan.
 * No scan of the whole graph happens here, so the UI may call it on every keystroke of a parameter input.
 *
 * No Node-only APIs.
 */
import { REASON_TEXT, SOURCE_LABELS } from '../detection/labels';
import { buildGraph } from '../graph/builder';
import { mapAndLink } from '../parsers/map-and-link';
import { applyOps } from '../remediation/apply';
import { addressOf, type RemediationContext } from '../remediation/context';
import { collidingSecret, decoyLabel, decoySecretDraft, decoySecretParameters, decoySecretParts, DECOY_SECRET_ID } from '../remediation/fixes/decoy/decoy-secret';
import { proposalId } from '../remediation/ids';
import { resolveParameters } from '../remediation/parameters';
import { buildProposal, planDigest } from '../remediation/propose';
import type { DecoyPathReport, DecoyReason, FixPlan, Op, ParameterValues, Proposal } from '../remediation/types';
import type { RawResource } from '../parsers/types';
import { partToRaw } from './parts';
import { holderOf, topPath } from './holder';
import { providerTooOld } from './provider';
import { stage1 } from './proof';
import type { DecoySuggestion } from './suggestion-types';
/** `from|to` or `from>to>kind` (a residual or choke step key) to the step. */
export function parseStep(key: string): { from: string; to: string } | undefined {
  const parts = key.split(/[|>]/);
  const [from, to] = parts;
  return from !== undefined && to !== undefined && from !== '' && to !== '' ? { from, to } : undefined;
}
function plan(selectionKey: string, proposal: Proposal): FixPlan {
  return { selection: { kind: 'decoy', key: selectionKey, decoyKind: DECOY_SECRET_ID }, proposals: [proposal], residual: [], conflicts: [], hardening: [], digest: planDigest([proposal]) };
}
function rejectedProposal(selectionKey: string, target: string, reason: DecoyReason, text: string): Proposal {
  return {
    id: proposalId([DECOY_SECRET_ID, selectionKey, 'rejected', reason]),
    generator: DECOY_SECRET_ID,
    target,
    rule: 'decoy',
    closes: [],
    summary: text,
    ops: [],
    textPlan: [],
    parameters: [],
    status: 'rejected',
    reason,
    mode: 'snippet',
    text,
  };
}
const EMPTY_LOGGING = { trail: null, selector: 'none' } as const;
function rejection(selectionKey: string, reason: DecoyReason, text: string, extra: Partial<DecoySuggestion> = {}): DecoySuggestion {
  const holder = extra.holder ?? null;
  return {
    step: selectionKey,
    kind: DECOY_SECRET_ID,
    holder,
    name: null,
    decoyNode: null,
    status: 'rejected',
    reason,
    text,
    touchStep: null,
    detectedAtStep: null,
    alertWired: null,
    logging: EMPTY_LOGGING,
    paths: [],
    ...extra,
    plan: plan(selectionKey, rejectedProposal(selectionKey, holder ?? selectionKey, reason, text)),
  };
}
/** Does the plan already let the holder read a secret of this name (an unconditional allow)? One extra map and build. */
function alreadyReadable(ctx: RemediationContext, holder: RawResource, name: string, holderNode: string, decoyNode: string): boolean {
  const parts = decoySecretParts({ ctx, holder, alreadyReadable: true }, { name, accountId: '000000000000', region: 'us-east-1', alertEmail: '<ALERT_EMAIL>', s3_bucket_name: 'x' }, true);
  const ops: Op[] = [];
  for (const part of parts.filter((p) => p.awsType === 'aws_secretsmanager_secret' || p.awsType === 'aws_secretsmanager_secret_version')) {
    const resource = partToRaw(part, { source: holder.source });
    if (resource !== undefined) ops.push({ op: 'add-resource', resource: { ...resource, ...(holder.providerRegion === undefined ? {} : { providerRegion: holder.providerRegion }) } });
  }
  const linked = mapAndLink(applyOps(ctx.raw, ops), ctx.mapOptions);
  const graph = buildGraph(linked.resources, { crownJewelPins: ctx.scanInput.crownJewelPins, requiredAccess: ctx.scanInput.requiredAccess, strict: false }).graph;
  return graph.edges.some((e) => e.from === holderNode && e.to === decoyNode && e.confidence === 'certain' && e.kind === 'read');
}
/**
 * Decoy suggestions for one step. The only kind on the required path is `decoy-secret`; the list has one entry.
 * `values` are the typed parameter values by proposal id, as for fixes.
 */
export function proposeDecoys(ctx: RemediationContext, key: string, values: ParameterValues = {}): DecoySuggestion[] {
  const step = parseStep(key);
  if (step === undefined) return [rejection(key, 'no-holder', 'The step must be written from|to.')];
  const selectionKey = `${step.from}|${step.to}`;
  const top = topPath(ctx.scan.attackPaths, step);
  if (top === undefined) return [rejection(selectionKey, 'no-holder', 'This step is on no listed attack path, so no decoy is placed on it.')];
  const found = holderOf(ctx.scan.graph, top, step);
  if (!found.ok) return [rejection(selectionKey, 'no-holder', 'The attacker holds no identity at or after this step, so a decoy has nothing to be read by.')];
  // A recognised decoy (shape check passed: `scan().decoys` lists only those) that this holder reads, recorded and wired,
  // already covers the route (decoys.md, "Placement"). A tagged resource that fails the shape check never covers it.
  const covering = ctx.scan.decoys.find((d) => d.holder === found.holder && d.detectedAtStep !== null && d.alertWired === true && d.firstAlertedStep !== null);
  if (covering !== undefined) {
    return [rejection(selectionKey, 'already-covered', `This route already has a decoy readable by ${addressOf(found.holder)}, alarm wired at step ${covering.firstAlertedStep}.`, { holder: found.holder, decoyNode: covering.node })];
  }
  const holderRaw = ctx.resources.get(addressOf(found.holder));
  if (holderRaw === undefined || holderRaw.awsType !== 'aws_iam_role') {
    return [rejection(selectionKey, 'no-holder', 'The identity at this point is not an IAM role of the plan, so the decoy cannot be granted to it.', { holder: found.holder })];
  }
  const old = providerTooOld(ctx.raw);
  if (old !== undefined) {
    return [rejection(selectionKey, 'provider-too-old', `The plan allows an AWS provider older than 5.27.0 (constraint "${old}"), which has no rule state that matches read-only management events, so the alarm could not be written.`, { holder: found.holder })];
  }
  const hasTrail = ctx.raw.some((r) => r.awsType === 'aws_cloudtrail');
  const specs = decoySecretParameters({ ctx, hasTrail });
  const label = decoyLabel(ctx, holderRaw);
  const id = proposalId([DECOY_SECRET_ID, holderRaw.address, 'secret']);
  const typed = values[id];
  const resolved = resolveParameters(specs, typed);
  const nameParam = resolved.parameters.find((p) => p.name === 'name');
  const name = typeof nameParam?.value === 'string' ? nameParam.value : undefined;
  const decoyAddress = `aws_secretsmanager_secret.${label.label}`;
  const decoyNode = `secret:${decoyAddress}`;
  if (name !== undefined) {
    const clash = collidingSecret(ctx, name);
    if (clash !== undefined) {
      return [rejection(selectionKey, 'name-collision', `The name "${name}" equals or starts the name of the existing secret "${clash}", so the decoy's ARN pattern and alarm would match it too. Choose another name.`, { holder: found.holder, name })];
    }
  }
  const readable = name !== undefined && alreadyReadable(ctx, holderRaw, name, found.holder, decoyNode);
  const draft = decoySecretDraft({ ctx, holder: holderRaw, alreadyReadable: readable }, hasTrail);
  const proposal = buildProposal(ctx, id, draft, [], typed);
  const need = (n: string): boolean => proposal.parameters.find((p) => p.name === n)?.value === undefined;
  const logging: DecoySuggestion['logging'] = hasTrail
    ? { trail: ctx.raw.filter((r) => r.awsType === 'aws_cloudtrail').length === 1 ? (ctx.raw.find((r) => r.awsType === 'aws_cloudtrail')?.address ?? null) : null, selector: 'none' }
    : { trail: 'new', selector: 'minimal-trail' };
  const base = { step: selectionKey, kind: DECOY_SECRET_ID, holder: found.holder, name: name ?? null, decoyNode, logging } as const;
  // Without the name, the account id or the Region no ARN can be written, so there is nothing to prove yet.
  if (name === undefined || need('accountId') || need('region')) {
    return [{ ...base, status: 'needs-parameters', text: proposal.summary, touchStep: null, detectedAtStep: null, alertWired: null, paths: [], plan: plan(selectionKey, proposal) }];
  }
  const proof = stage1({ ctx, ops: proposal.ops, decoyNode, holder: found.holder, step, name });
  const topRoute = proof.routes[0];
  const touchStep = topRoute === undefined ? null : topRoute.nodes.length - 1;
  const detectedAtStep = proof.touchLogged === true ? touchStep : null;
  const paths: DecoyPathReport[] = proof.routes.map((r) => ({
    key: r.path.nodes.join('>'),
    id: r.path.id,
    decoyRoute: r.nodes,
    loggedRoute: r.loggedRoute,
    before: r.report.before,
    after: r.report.after,
    gain: r.report.gain,
  }));
  const common = { ...base, touchStep, detectedAtStep, alertWired: proof.alertWired, paths };
  if (!proof.decoyPresent || proof.touchLogged !== true) {
    const why = proof.touchReason === undefined ? 'the holder cannot read the decoy in the patched plan' : REASON_TEXT[proof.touchReason as keyof typeof REASON_TEXT];
    const text = `A trap no log can see is no trap. Reading the decoy would need ${SOURCE_LABELS['cloudtrail-mgmt']}, and ${why}. This plan edits no trail, so the decoy is not offered.`;
    return [rejection(selectionKey, 'unlogged-trap', text, { ...common, status: 'rejected' })];
  }
  if (proof.alertWired !== true) {
    return [rejection(selectionKey, 'decoy-unwired', 'The decoy would be recorded, but the alert route (rule, target and topic policy) cannot be shown to be wired.', { ...common, status: 'rejected' })];
  }
  return [{ ...common, status: proposal.status === 'ready' ? 'ready' : 'needs-parameters', text: proposal.summary, plan: plan(selectionKey, proposal) }];
}
