/**
 * proposeFixes: from a selection (a choke point, the minimal fix set, a finding) to proposals and residual steps.
 *
 *   step -> edges -> edge sources -> generator -> proposal (ops + text plan + parameters)
 *
 * No scan happens here, so the UI can call it on every keystroke of a parameter input. A step is closed only
 * when every edge of it (every parallel kind, every source) has a proposal; otherwise the whole step is residual
 * and its partial proposals are not offered.
 *
 * No Node-only APIs.
 */
import { estimateFixCost, makeFixCostContext, stepFixCost } from '../analysis/fix-cost';
import { chokePoints } from '../analysis/choke-points';
import { stepKey, type ChokeStep } from '../analysis/fix-types';
import { GraphBuildError } from '../graph/errors';
import { compareStrings } from '../graph/ids';
import type { Edge } from '../graph/model';
import { isUnsourced, type EdgeSource } from '../parsers/aws/sources';
import { addressOf, type RemediationContext } from './context';
import { GENERATORS, GUIDANCE_RULES } from './fixes';
import type { GeneratorDraft, GeneratorResult } from './fixes/types';
import { canonicalJson, hash64, proposalId } from './ids';
import { resolveParameters } from './parameters';
import { residualStep } from './residual';
import { renderProposalText } from './text/render';
import type { Conflict, FixPlan, Op, ParameterValues, Proposal, ResidualStep, Selection } from './types';

const addressKey = (edge: Edge): string => `${edge.from === 'internet' ? 'internet' : addressOf(edge.from)}|${edge.kind}|${addressOf(edge.to)}`;

interface StepDrafts {
  step: ChokeStep;
  key: string;
  drafts: GeneratorDraft[];
}

interface StepFailure {
  step: ChokeStep;
  key: string;
  edges: Edge[];
  why: ResidualStep['why'];
}

/** Try the generators for one source of one edge. */
function tryGenerators(ctx: RemediationContext, edge: Edge, source: EdgeSource): GeneratorResult {
  const raw = ctx.resources.get(source.address);
  if (raw === undefined) return { ok: false, why: 'not-editable' };
  const rule = estimateFixCost(edge, ctx.scan.graph);
  const failures: string[] = [];
  for (const generator of GENERATORS) {
    if (!generator.rules.includes(rule.rule) || !generator.applies(edge, ctx)) continue;
    const result = generator.propose({ ctx, edge, rule, source, raw });
    if (result.ok) return result;
    failures.push(result.why);
  }
  if (failures.includes('not-splittable')) return { ok: false, why: 'not-splittable' };
  return { ok: false, why: 'not-editable' };
}

function resolveStep(ctx: RemediationContext, step: ChokeStep): StepDrafts | StepFailure {
  const key = stepKey(step);
  const edges = step.edgeIds.map((id) => ctx.edgeByKey.get(id)).filter((e): e is Edge => e !== undefined);
  const drafts: GeneratorDraft[] = [];
  for (const edge of edges) {
    const rule = estimateFixCost(edge, ctx.scan.graph);
    if (GUIDANCE_RULES.includes(rule.rule)) return { step, key, edges, why: 'guidance' };
    const sources = ctx.edgeSources.get(addressKey(edge)) ?? [];
    if (sources.length === 0 || sources.some(isUnsourced)) return { step, key, edges, why: 'no-source' };
    for (const source of sources) {
      const result = tryGenerators(ctx, edge, source);
      if (!result.ok) return { step, key, edges, why: result.why === 'not-splittable' ? 'not-splittable' : 'not-editable' };
      drafts.push(result.draft);
    }
  }
  return { step, key, drafts };
}

const isFailure = (r: StepDrafts | StepFailure): r is StepFailure => 'why' in r;

/** Steps named by a selection. */
function stepsOf(ctx: RemediationContext, selection: Selection): ChokeStep[] {
  if (selection.kind === 'fixSet') return [...ctx.scan.minimalFixSet.steps];
  if (selection.kind === 'choke') {
    const known = [...ctx.scan.chokePoints.edges, ...ctx.scan.minimalFixSet.steps].find((s) => stepKey(s) === selection.key);
    // Any step used by a listed attack path can be fixed too, not only the ones the scan lists as choke points.
    const found = known ?? chokePoints(ctx.scan.graph, ctx.scan.attackPaths, { topEdges: Number.POSITIVE_INFINITY, minCloses: 1 }).edges.find((s) => stepKey(s) === selection.key);
    if (found === undefined) throw new GraphBuildError('INVALID_RESOURCE', `proposeFixes: ${selection.key} is not a step of any listed attack path or of the minimal fix set`);
    return [found];
  }
  if (selection.kind === 'visibility') throw new GraphBuildError('INVALID_RESOURCE', 'proposeFixes: a visibility selection is planned with proposeVisibility');
  if (selection.kind === 'decoy') throw new GraphBuildError('INVALID_RESOURCE', 'proposeFixes: a decoy selection is planned with proposeDecoys (a decoy is never part of a fix set)');
  const node = ctx.nodeById.get(selection.node);
  if (node === undefined) throw new GraphBuildError('INVALID_RESOURCE', `proposeFixes: ${selection.node} is not a node of the graph`);
  if (!node.findings.includes(selection.finding)) throw new GraphBuildError('INVALID_RESOURCE', `proposeFixes: ${selection.node} has no finding ${selection.finding}`);
  return [];
}

/** The ops of a plan, de-duplicated (identical ops of two proposals are applied once) and in a fixed order. */
export function collectOps(proposals: readonly Proposal[]): Op[] {
  const seen = new Map<string, Op>();
  for (const proposal of proposals) for (const op of proposal.ops) seen.set(canonicalJson(op), op);
  return [...seen.entries()].sort((a, b) => compareStrings(a[0], b[0])).map(([, op]) => op);
}

function findConflicts(proposals: readonly Proposal[]): Conflict[] {
  const bySite = new Map<string, Array<{ id: string; value: string; target: string; attribute: string }>>();
  for (const proposal of proposals) {
    for (const op of proposal.ops) {
      if (op.op !== 'set' && op.op !== 'json-set') continue;
      const attribute = op.op === 'json-set' ? `${op.path}${op.pointer}` : op.path;
      const key = `${op.address}\u0000${attribute}`;
      const list = bySite.get(key) ?? [];
      list.push({ id: proposal.id, value: canonicalJson(op.value), target: op.address, attribute });
      bySite.set(key, list);
    }
  }
  const conflicts: Conflict[] = [];
  for (const entries of bySite.values()) {
    if (new Set(entries.map((e) => e.value)).size <= 1) continue;
    const first = entries[0];
    if (first === undefined) continue;
    const ids = [...new Set(entries.map((e) => e.id))].sort(compareStrings);
    conflicts.push({ proposals: ids, target: first.target, attribute: first.attribute, message: `${ids.join(' and ')} set ${first.target} ${first.attribute} to different values.` });
  }
  return conflicts.sort((a, b) => compareStrings(`${a.target}${a.attribute}`, `${b.target}${b.attribute}`));
}

/** A proposal from a generator's draft: parameter values resolved and checked, ops and text plan built, text rendered. */
export function buildProposal(ctx: RemediationContext, id: string, draft: GeneratorDraft, closes: string[], typed: ParameterValues[string] | undefined): Proposal {
  const resolved = resolveParameters(draft.parameters, typed);
  const built = draft.build(resolved.values);
  const partial: Proposal = {
    id,
    generator: String(draft.site[0]),
    target: draft.target,
    rule: draft.rule,
    closes: closes.sort(compareStrings),
    summary: built.summary,
    ops: built.ops,
    textPlan: built.textPlan,
    parameters: resolved.parameters,
    status: resolved.complete ? 'ready' : 'needs-parameters',
    mode: 'snippet',
    text: '',
  };
  return { ...partial, ...renderProposalText(ctx, partial) };
}

/**
 * Hardening that lowers the risk of a step the fix cannot close (IMDSv2 for a `runs-as` edge from an instance).
 * Offered as a mitigation of the residual step; it closes nothing, so it is never validated or part of the fix patch.
 */
function hardeningFor(ctx: RemediationContext, edges: readonly Edge[], key: string): Proposal[] {
  const out: Proposal[] = [];
  for (const edge of edges) {
    for (const generator of GENERATORS) {
      if (!generator.hardening || !generator.applies(edge, ctx)) continue;
      const raw = ctx.resources.get(addressOf(edge.from));
      if (raw === undefined) continue;
      const result = generator.propose({ ctx, edge, rule: estimateFixCost(edge, ctx.scan.graph), source: { address: raw.address, attributePath: '' }, raw });
      if (result.ok) out.push(buildProposal(ctx, proposalId(result.draft.site), result.draft, [key], undefined));
    }
  }
  return out;
}
/** FNV-1a over the sorted ops, parameter values, modes and rendered text of a plan. */
export function planDigest(proposals: readonly Proposal[], hardening: readonly Proposal[] = []): string {
  return hash64(
    canonicalJson({
      ops: collectOps(proposals),
      parameters: proposals.map((p) => [p.id, p.parameters.map((x) => [x.name, x.value ?? null])]),
      modes: proposals.map((p) => [p.id, p.mode, p.modeReason ?? null, p.text]),
      hardening: hardening.map((p) => [p.id, p.mode, p.text]),
    }),
  );
}

export function proposeFixes(ctx: RemediationContext, selection: Selection, values: ParameterValues = {}): FixPlan {
  const steps = stepsOf(ctx, selection);
  const fixCostCtx = makeFixCostContext(ctx.scan.graph);

  const residual: ResidualStep[] = [];
  const hardening: Proposal[] = [];
  const merged = new Map<string, { draft: GeneratorDraft; closes: Set<string> }>();
  for (const step of [...steps].sort((a, b) => compareStrings(stepKey(a), stepKey(b)))) {
    const result = resolveStep(ctx, step);
    if (isFailure(result)) {
      const step = residualStep(ctx, { key: result.key, edges: result.edges, estimate: stepFixCost(result.edges, fixCostCtx), why: result.why });
      const offered = hardeningFor(ctx, result.edges, result.key);
      for (const p of offered) if (!hardening.some((h) => h.id === p.id)) hardening.push(p);
      step.mitigations.splice(1, 0, ...offered.map((p) => ({ kind: 'hardening' as const, text: p.summary, ref: p.generator, available: true, proposalId: p.id })));
      residual.push(step);
      continue;
    }
    for (const draft of result.drafts) {
      const id = proposalId(draft.site);
      const existing = merged.get(id);
      if (existing === undefined) merged.set(id, { draft, closes: new Set([result.key]) });
      else existing.closes.add(result.key);
    }
  }

  const proposals: Proposal[] = [];
  for (const [id, { draft, closes }] of merged) proposals.push(buildProposal(ctx, id, draft, [...closes], values[id]));  proposals.sort((a, b) => compareStrings(`${a.closes[0] ?? ''}\u0000${a.generator}\u0000${a.target}\u0000${a.id}`, `${b.closes[0] ?? ''}\u0000${b.generator}\u0000${b.target}\u0000${b.id}`));
  residual.sort((a, b) => compareStrings(a.key, b.key));

  const conflicts = findConflicts(proposals);
  const digest = planDigest(proposals, hardening);
  return { selection, proposals, residual, conflicts, hardening: hardening.sort((x, y) => compareStrings(x.id, y.id)), digest };
}
