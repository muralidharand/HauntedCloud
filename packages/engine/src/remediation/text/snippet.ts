/**
 * Snippet mode: the corrected HCL attribute or statement for a resource address, for a user who has only the
 * plan (or whose `.tf` the editors could not edit safely). Always labelled with where to apply it.
 *
 * No Node-only APIs.
 */
import { applyOps } from '../apply';
import type { RemediationContext } from '../context';
import { isObject, policyStatements } from '../fixes/common';
import { hclBlockLines } from './render-plan';
import type { HclExpr, Proposal } from '../types';

export const snippetLabel = (address: string): string => `apply this to ${address} in your Terraform`;

const exprText = (expr: HclExpr): string => ('literal' in expr ? JSON.stringify(expr.literal) : expr.ref);

/** HCL text of a JSON-like value; objects and lists of several entries are written on several lines. */
export function hclValue(value: unknown, indent = ''): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return 'null';
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.length === 1) return `[${hclValue(value[0], indent)}]`;
    return `[\n${value.map((v) => `${inner}${hclValue(v, inner)}`).join(',\n')}\n${indent}]`;
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    const width = Math.max(...keys.map((k) => k.length));
    return `{\n${keys.map((k) => `${inner}${k.padEnd(width)} = ${hclValue(value[k], inner)}`).join('\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** The snippet text of a proposal (the label, then what to write). */
export function renderSnippet(ctx: RemediationContext, proposal: Pick<Proposal, 'target' | 'ops' | 'textPlan' | 'summary'>): string {
  const lines = [`# ${snippetLabel(proposal.target)}`, `# ${proposal.summary}`];
  let patched: ReturnType<typeof applyOps> | undefined;
  try {
    patched = applyOps(ctx.raw, proposal.ops);
  } catch {
    patched = undefined;
  }
  for (const plan of proposal.textPlan) {
    if (plan.kind === 'set-attribute') {
      lines.push(`${plan.attribute} = ${exprText(plan.to)}`);
    } else if (plan.kind === 'policy-statement' || plan.kind === 'policy-statement-split') {
      const raw = patched?.find((r) => r.address === plan.address);
      const statements = raw === undefined ? undefined : policyStatements(raw, plan.attribute);
      const statement = statements?.[plan.statementIndex];
      if (statement === undefined) {
        lines.push(`# (statement ${String(plan.statementIndex)} of ${plan.attribute} could not be shown)`);
        continue;
      }
      lines.push(`# ${plan.kind === 'policy-statement' ? 'replace' : 'change'} statement ${String(plan.statementIndex)} of ${plan.attribute} with:`, hclValue(statement));
      if (plan.kind === 'policy-statement-split' && statements !== undefined) {
        lines.push('# and add this statement to the same list:', hclValue(statements[statements.length - 1]));
      }
    } else if (plan.kind === 'insert-block') {
      lines.push(`# add this block inside ${plan.address}:`, ...hclBlockLines(plan.block, '').map((l) => l));
    } else if (plan.kind === 'append-block') {
      lines.push(`${plan.blockKind ?? 'resource'} ${JSON.stringify(plan.resourceType)} ${JSON.stringify(plan.name)} {`);
      for (const attribute of plan.attributes) lines.push(`  ${attribute.name} = ${typeof attribute.value === 'object' ? attribute.value.ref : JSON.stringify(attribute.value)}`);
      for (const nested of plan.blocks ?? []) lines.push(...hclBlockLines(nested, '  '));
      lines.push('}');
    } else {
      lines.push(`# ${plan.attribute}: replace ${plan.from} with ${plan.to.map(exprText).join(', ') || '(remove it)'}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
