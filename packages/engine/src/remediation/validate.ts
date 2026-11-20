/**
 * Validation: apply the ops of a plan to the `RawResource` attributes (never to the graph), run `mapAndLink`
 * and `scan` again, and compare with the scan before by reachability (remediation.md, "Validation result").
 * Paths are not enumerated for the comparison: the scan's top-k paths are shown, not used for any decision.
 *
 * Validation runs on request only. `approveFixes` refuses a validation that was not run on the exact plan
 * (same digest), so any parameter or patch change invalidates it.
 *
 * No Node-only APIs.
 */
import { hopDistances, listCrownJewels, withoutDecoys } from '../analysis/basics';
import { validateDecoy } from '../decoys/validate';
import { blastRadius } from '../analysis/blast-radius';
import type { AnalyzedScanResult } from '../analysis/types';
import { compareStrings, INTERNET_ID } from '../graph/ids';
import { edgeKey } from '../graph/serialize';
import { scanPatched } from './rescan';
import type { RemediationContext } from './context';
import { collectOps } from './propose';
import {
  OVERRIDABLE_FLAGS,
  type Approval,
  type Flag,
  type FixPlan,
  type Op,
  type Validation,
  type ValidationDetection,
  type ValidationResult,
  type Warning,
} from './types';

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

interface Summary {
  reachable: string[];
  jewels: string[];
  exposed: number;
  blast: { nodeCount: number; crownJewelCount: number; totalSensitivity: number };
  minCut: number;
  removesRequiredAccess: boolean;
  edgeKeys: Set<string>;
  listed: string[];
  topRisk: number;
  /** Detection of the listed paths: 
odes.join('>'), node ids, silent steps and stealth. */
  detection: Array<{ path: string; nodes: string[]; silent: number; stealth: number }>;
}

function summarize(result: AnalyzedScanResult): Summary {
  const graph = result.graph;
  const distances = hopDistances(graph, INTERNET_ID);
  const reachable = [...distances.keys()].filter((id) => id !== INTERNET_ID).sort(compareStrings);
  const jewelIds = listCrownJewels(graph, result.crownJewelPins);
  const jewels = jewelIds.filter((id) => distances.has(id)).sort(compareStrings);
  const sensitivity = new Map(graph.nodes.map((n) => [n.id, n.sensitivity]));
  const radius = blastRadius(graph, INTERNET_ID, { pins: result.crownJewelPins });
  return {
    reachable,
    jewels,
    exposed: round4(jewels.reduce((sum, id) => sum + (sensitivity.get(id) ?? 0), 0)),
    blast: { nodeCount: radius.nodes.length, crownJewelCount: radius.crownJewels.length, totalSensitivity: radius.totalSensitivity },
    minCut: result.minimalFixSet.cost,
    removesRequiredAccess: result.minimalFixSet.removesRequiredAccess === true,
    // Real edges only: an edge of a decoy (the holder to decoy read) is reported in the `decoy` block, not as an added edge.
    edgeKeys: new Set(withoutDecoys(graph).edges.map((e) => edgeKey(e))),
    listed: result.attackPaths.map((p) => p.nodes.join('>')),
    topRisk: result.attackPaths.reduce((max, p) => Math.max(max, p.risk.score), 0),
    detection: result.attackPaths.map((p, i) => ({ path: p.nodes.join('>'), nodes: [...p.nodes], silent: result.detection.paths[i]?.silentSteps ?? 0, stealth: result.detection.paths[i]?.stealth ?? 0 })),
  };
}

const FLAG_ORDER: readonly Flag[] = ['opens-path', 'breaks-required-access', 'unresolved-parameters', 'invalid-patch', 'no-visibility-gain', 'unlogged-trap', 'decoy-unwired', 'decoy-changes-real'];

/** Before and after detection of the listed paths (matched by 
odes.join('>'); a path that is gone has no after value). */
function detectionOf(before: Summary, after: Summary): ValidationDetection {
  const afterByPath = new Map(after.detection.map((d) => [d.path, d]));
  const listedPaths = before.detection.flatMap((b) => {
    const a = afterByPath.get(b.path);
    return a === undefined ? [] : [{ path: b.path, stealthBefore: b.stealth, stealthAfter: a.stealth, silentBefore: b.silent, silentAfter: a.silent }];
  });
  return { silentStepsBefore: before.detection.reduce((s, d) => s + d.silent, 0), silentStepsAfter: after.detection.reduce((s, d) => s + d.silent, 0), listedPaths };
}

/** A visibility plan must lower the stealth of the first listed path that uses the targeted step. */
function lacksVisibilityGain(detection: ValidationDetection, before: Summary, key: string): boolean {
  const at = key.indexOf('|');
  const from = key.slice(0, at);
  const to = key.slice(at + 1);
  const path = before.detection.find((d) => d.nodes.some((n, i) => n === from && d.nodes[i + 1] === to));
  const entry = path === undefined ? undefined : detection.listedPaths.find((l) => l.path === path.path);
  return entry === undefined || !(entry.stealthAfter < entry.stealthBefore);
}

function assemble(before: Summary, after: Summary, ctx: RemediationContext, planDigest: string, flags: Flag[], warnings: Warning[], message?: string, visibilityKey?: string): Validation {
  const detection = detectionOf(before, after);
  const afterJewels = new Set(after.jewels);
  const beforeReach = new Set(before.reachable);
  const newlyReachable = after.reachable.filter((id) => !beforeReach.has(id));
  const removed = [...before.edgeKeys].filter((k) => !after.edgeKeys.has(k)).sort(compareStrings);
  const added = [...after.edgeKeys].filter((k) => !before.edgeKeys.has(k)).sort(compareStrings);
  const broken = ctx.scan.requiredAccess
    .map((r) => ({ from: r.from, to: r.to, kind: r.kind, key: `${r.from}|${r.kind}|${r.to}` }))
    .filter((r) => before.edgeKeys.has(r.key) && !after.edgeKeys.has(r.key))
    .map(({ from, to, kind }) => ({ from, to, kind }));

  const found = new Set<Flag>(flags);
  if (visibilityKey !== undefined && !flags.includes('invalid-patch') && !flags.includes('unresolved-parameters') && lacksVisibilityGain(detection, before, visibilityKey)) found.add('no-visibility-gain');
  if (newlyReachable.length > 0) found.add('opens-path');
  if (broken.length > 0) found.add('breaks-required-access');
  const allWarnings = new Set<Warning>(warnings);
  if (added.length > 0) allWarnings.add('adds-edge');
  const ordered = FLAG_ORDER.filter((f) => found.has(f));
  const beforeSet = new Set(before.listed);
  const afterSet = new Set(after.listed);

  return {
    status: ordered.length > 0 ? 'flagged' : 'ok',
    canApprove: ordered.length === 0,
    flags: ordered,
    warnings: [...allWarnings],
    planDigest,
    ...(message === undefined ? {} : { message }),
    reachability: {
      jewelsBefore: before.jewels,
      jewelsAfter: after.jewels,
      jewelsClosed: before.jewels.filter((id) => !afterJewels.has(id)),
      newlyReachable,
      reachableBefore: before.reachable.length,
      reachableAfter: after.reachable.length,
    },
    edges: { removed, added },
    minCut: { before: before.minCut, after: after.minCut, removesRequiredAccessAfter: after.removesRequiredAccess },
    exposedSensitivity: { before: before.exposed, after: after.exposed },
    blastRadius: { before: before.blast, after: after.blast },
    listedPaths: {
      before: before.listed,
      after: after.listed,
      removed: before.listed.filter((p) => !afterSet.has(p)),
      added: after.listed.filter((p) => !beforeSet.has(p)),
    },
    topRisk: { before: before.topRisk, after: after.topRisk },
    detection,
    requiredAccess: { intact: broken.length === 0, broken },
  };
}

/** Apply ops, re-map, re-scan, compare. Never throws: a failure is the flag `invalid-patch`. */
function validateOps(ctx: RemediationContext, ops: readonly Op[], planDigest: string, before: Summary, visibilityKey?: string): Validation {
  try {
    const after = scanPatched(ctx, ops);
    return assemble(before, summarize(after), ctx, planDigest, [], [], undefined, visibilityKey);
  } catch (error) {
    return assemble(before, before, ctx, planDigest, ['invalid-patch'], [], error instanceof Error ? error.message : 'the patched model could not be scanned');
  }
}

/**
 * A decoy plan: the same re-scan and comparison over the REAL graph, plus the `decoy` block and its flags. A rejected
 * proposal has no patch to check: its reason decides the flag, and it can never be approved.
 */
function validateDecoyPlan(ctx: RemediationContext, plan: FixPlan, before: Summary): Validation {
  const rejected = plan.proposals.find((p) => p.status === 'rejected');
  if (rejected !== undefined) {
    const flag: Flag = rejected.reason === 'unlogged-trap' ? 'unlogged-trap' : rejected.reason === 'decoy-unwired' ? 'decoy-unwired' : 'invalid-patch';
    return assemble(before, before, ctx, plan.digest, [flag], [], rejected.text);
  }
  try {
    const afterScan = scanPatched(ctx, collectOps(plan.proposals));
    const checked = validateDecoy(ctx, plan, afterScan);
    const validation = assemble(before, summarize(afterScan), ctx, plan.digest, checked.flags, checked.warnings, checked.message);
    return checked.decoy === undefined ? validation : { ...validation, decoy: checked.decoy };
  } catch (error) {
    return assemble(before, before, ctx, plan.digest, ['invalid-patch'], [], error instanceof Error ? error.message : 'the patched model could not be scanned');
  }
}
export interface ValidateOptions {
  /** Also validate each proposal alone (one scan each). Never used to approve anything. */
  perProposal?: boolean;
}

export function validateFixes(ctx: RemediationContext, plan: FixPlan, options: ValidateOptions = {}): ValidationResult {
  const before = summarize(ctx.scan);
  if (plan.conflicts.length > 0) {
    return { combined: assemble(before, before, ctx, plan.digest, ['invalid-patch'], [], plan.conflicts.map((c) => c.message).join(' ')) };
  }
  if (plan.proposals.some((p) => p.status === 'needs-parameters')) {
    return { combined: assemble(before, before, ctx, plan.digest, ['unresolved-parameters'], [], 'Some proposals still need a value.') };
  }
  if (plan.selection.kind === 'decoy') {
    const combined = validateDecoyPlan(ctx, plan, before);
    return options.perProposal === true ? { combined, perProposal: Object.fromEntries(plan.proposals.map((p) => [p.id, combined])) } : { combined };
  }
  const visibilityKey = plan.selection.kind === 'visibility' ? plan.selection.key : undefined;
  const combined = validateOps(ctx, collectOps(plan.proposals), plan.digest, before, visibilityKey);
  if (options.perProposal !== true) return { combined };
  const perProposal: Record<string, Validation> = {};
  for (const proposal of plan.proposals) perProposal[proposal.id] = validateOps(ctx, proposal.ops, plan.digest, before, visibilityKey);
  return { combined, perProposal };
}

/** True when the validation was run on exactly this plan (same ops, values, modes and patch text). */
export function validationIsCurrent(plan: FixPlan, validation: Validation | undefined | null): boolean {
  return validation !== undefined && validation !== null && validation.planDigest === plan.digest;
}

export function approveFixes(plan: FixPlan, validation: Validation, options: { override?: boolean } = {}): Approval {
  if (!validationIsCurrent(plan, validation)) return { approved: false, reason: 'stale-validation', flags: validation.flags };
  if (validation.flags.length === 0) return { approved: true, overridden: false, overriddenFlags: [] };
  if (options.override === true && validation.flags.every((f) => OVERRIDABLE_FLAGS.includes(f))) {
    return { approved: true, overridden: true, overriddenFlags: validation.flags };
  }
  return { approved: false, reason: 'flagged', flags: validation.flags };
}
