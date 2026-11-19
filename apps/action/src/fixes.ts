/** Fix sections for the new paths (the head's fix set restricted to steps on new paths). Proposals only; nothing is applied. */
import {
  proposeFixes,
  renderPatch,
  stepKey,
  type FixPlan,
  type FixSection,
  type PathChange,
  type Proposal,
  type RemediationContext,
  type ResidualStep,
} from '@hauntedcloud/engine';

interface FixView {
  needs: string[];
  diff: string | null;
  snippets: string | null;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Step keys of the new paths, as the remediation `choke` selection names them. */
function newPathStepKeys(changes: readonly PathChange[]): Set<string> {
  const keys = new Set<string>();
  for (const c of changes) {
    c.path.edgeKinds.forEach((kind, i) => keys.add(stepKey({ from: c.path.nodes[i] as string, to: c.path.nodes[i + 1] as string, kind })));
  }
  return keys;
}

function viewOf(plan: FixPlan, ctx: RemediationContext): FixView {
  const patch = renderPatch(ctx, plan);
  const needs: string[] = [];
  for (const proposal of plan.proposals) {
    for (const p of proposal.parameters) if (p.required && p.value === undefined) needs.push(`${p.label} (${proposal.target})`);
  }
  return { needs, diff: patch.diff?.text ?? null, snippets: patch.snippets?.text ?? null };
}

function sections(view: FixView): FixSection[] {
  const out: FixSection[] = [];
  const needs = view.needs.map((n) => `Needs a value: ${n}`).join('\n\n');
  const prefix = needs === '' ? '' : `${needs}\n\n`;
  if (view.diff !== null) out.push({ title: 'Fix for the new paths (diff)', body: `${prefix}\`\`\`\`diff\n${view.diff.trimEnd()}\n\`\`\`\`` });
  if (view.snippets !== null) out.push({ title: 'Fix for the new paths (snippets)', body: `${view.diff === null ? prefix : ''}\`\`\`\`diff\n${view.snippets.trimEnd()}\n\`\`\`\`` });
  return out;
}

export function fixSectionsForNewPaths(
  ctx: RemediationContext | null,
  fixSetSteps: readonly { from: string; to: string; kind: string }[],
  newPaths: readonly PathChange[],
): { sections: FixSection[]; error: string | null } {
  const wanted = newPathStepKeys(newPaths);
  const keys = fixSetSteps.map((s) => stepKey(s)).filter((k) => wanted.has(k));
  if (ctx === null || keys.length === 0) return { sections: [], error: null };
  try {
    const proposals = new Map<string, Proposal>();
    const residual = new Map<string, ResidualStep>();
    for (const key of [...keys].sort()) {
      const plan = proposeFixes(ctx, { kind: 'choke', key });
      for (const p of plan.proposals) if (!proposals.has(p.id)) proposals.set(p.id, p);
      for (const r of plan.residual) if (!residual.has(r.key)) residual.set(r.key, r);
    }
    const merged: FixPlan = {
      selection: { kind: 'fixSet' },
      proposals: [...proposals.values()].sort((a, b) => byText(a.id, b.id)),
      residual: [...residual.values()].sort((a, b) => byText(a.key, b.key)),
      conflicts: [],
      hardening: [],
      digest: '',
    };
    return { sections: sections(viewOf(merged, ctx)), error: null };
  } catch (err) {
    return { sections: [], error: err instanceof Error ? err.message : String(err) };
  }
}
