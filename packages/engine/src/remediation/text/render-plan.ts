/**
 * Turn the text plans of a proposal into edits of the `.tf` files, or say why that cannot be done.
 *
 * Supported: `policy-statement` (replace entries of one field of one statement of a `jsonencode` policy) and
 * `set-attribute` (replace the value of a top-level attribute). Everything else is `not-editable`, and the proposal
 * is shown as a snippet instead.
 *
 * No Node-only APIs.
 */
import { entriesOf, isObject, policyStatements } from '../fixes/common';
import { isHclSafe } from '../parameters';
import type { RemediationContext, SourceFile } from '../context';
import { eolOf, lineStartOf } from './lexer';
import type { HclBlock, HclExpr, ModeReason, TextPlan } from '../types';

import { findAttribute, locateResourceBlock, nestedBlocks, parseValue, scalarOf, stringEntries, type Block, type Value } from './hcl-block';
import { conditionValue, fieldStrings, locatePolicy, replaceInField, sameAsPlan, type TextEdit } from './policy-edit';

export type RenderResult = { ok: true; edits: TextEdit[] } | { ok: false; reason: ModeReason };
const notEditable: RenderResult = { ok: false, reason: 'not-editable' };

/** `"literal"` for a literal (refused when it holds a character that could end the string), a bare reference otherwise. */
function renderExpr(expr: HclExpr): string | undefined {
  if ('literal' in expr) return isHclSafe(expr.literal) ? `"${expr.literal}"` : undefined;
  return /^[A-Za-z_][A-Za-z0-9_.\-[\]"]*$/.test(expr.ref) ? expr.ref : undefined;
}

function renderAll(exprs: readonly HclExpr[]): string[] | undefined {
  const out: string[] = [];
  for (const expr of exprs) {
    const text = renderExpr(expr);
    if (text === undefined) return undefined;
    out.push(text);
  }
  return out;
}

function renderOne(ctx: RemediationContext, plan: TextPlan): RenderResult {
  if (plan.kind === 'policy-statement-split') return notEditable;
  const located = locateResourceBlock(ctx.sourceFiles, plan.kind === 'append-block' ? plan.afterAddress : plan.address);
  if (!located.ok) return { ok: false, reason: located.reason };
  const { file, parsed, block } = located;

  if (plan.kind === 'append-block') return renderAppend(plan, file, block);
  if (plan.kind === 'insert-block') return renderInsert(file, parsed.text, block, hclBlockLines(plan.block, '  '));

  if (plan.kind === 'set-attribute') {
    let container: Pick<typeof block, 'open' | 'close'> = block;
    if (plan.block !== undefined) {
      const nested = nestedBlocks(parsed, block, plan.block.name);
      if (nested.length !== 1) return notEditable; // none: nothing to edit (creating the block is not supported); several: ambiguous
      container = nested[0] as (typeof nested)[number];
    }
    const attribute = findAttribute(parsed, container, plan.attribute);
    if (attribute === undefined && plan.insertIfMissing === true && plan.block === undefined) {
      const value = renderExpr(plan.to);
      if (value === undefined || !/^[a-z_]+$/.test(plan.attribute)) return notEditable;
      return renderInsert(file, parsed.text, block, [`  ${plan.attribute} = ${value}`]);
    }
    const scalar = attribute === undefined ? undefined : scalarOf(parsed, attribute);
    if (scalar === undefined) return notEditable;
    if (plan.from !== undefined && scalar.text !== plan.from) return notEditable;
    const to = renderExpr(plan.to);
    if (to === undefined) return notEditable;
    return { ok: true, edits: [{ file: file.name, start: scalar.token.start, end: scalar.token.end, replacement: to }] };
  }

  if (plan.kind === 'replace-list-entry') {
    let container: Pick<typeof block, 'open' | 'close'> = block;
    if (plan.block !== undefined) {
      // A nested block is found by what it says (ports and protocol), never by its position: the plan lists
      // `ingress` as a set, so its order is not the order in the file. Exactly one block must match.
      const matching = nestedBlocks(parsed, block, plan.block.name).filter((candidate) =>
        Object.entries(plan.block?.match ?? {}).every(([key, expected]) => {
          const attribute = findAttribute(parsed, candidate, key);
          const scalar = attribute === undefined ? undefined : scalarOf(parsed, attribute);
          return scalar !== undefined && scalar.text === String(expected);
        }),
      );
      if (matching.length !== 1) return notEditable;
      container = matching[0] as (typeof matching)[number];
    }
    const attribute = findAttribute(parsed, container, plan.attribute);
    if (attribute === undefined) return notEditable;
    let value;
    try {
      const parsedValue = parseValue(parsed.tokens, attribute.valueFirst);
      if (parsedValue.next !== attribute.valueLast + 1) return notEditable;
      value = parsedValue.value;
    } catch {
      return notEditable;
    }
    const to = renderAll(plan.to);
    if (to === undefined) return notEditable;
    const edited = replaceInField(parsed, value, [{ from: plan.from, to }]);
    return edited.ok ? { ok: true, edits: edited.edits.map((e) => ({ ...e, file: file.name })) } : notEditable;
  }
  // policy-statement
  const policy = locatePolicy(parsed, block, plan.attribute);
  const statement = policy?.statements[plan.statementIndex];
  const raw = ctx.resources.get(plan.address);
  if (policy === undefined || statement === undefined || raw === undefined) return notEditable;
  const planned = policyStatements(raw, plan.attribute)?.[plan.statementIndex];
  if (planned === undefined || !isObject(planned)) return notEditable;

  // The statement in the text must be the statement of the plan: same Effect, same actions, same condition key.
  const effect = entryOfString(statement, 'Effect');
  if (effect === undefined || effect !== planned.Effect) return notEditable;
  if (plan.expect.actions !== undefined) {
    const written = fieldStrings(statement, 'Action');
    if (written === undefined || !sameAsPlan(statement, 'Action', entriesOf(planned.Action))) return notEditable;
    const lower = new Set(written.map((a) => a.toLowerCase()));
    if (!plan.expect.actions.some((a) => lower.has(a.toLowerCase()))) return notEditable;
  }

  let target;
  if (plan.field === 'ConditionValue') {
    if (plan.conditionPath === undefined || plan.expect.conditionKey === undefined || plan.conditionPath[1] !== plan.expect.conditionKey) return notEditable;
    target = conditionValue(statement, plan.conditionPath);
    const plannedCondition = isObject(planned.Condition) ? (planned.Condition as Record<string, unknown>)[plan.conditionPath[0] as string] : undefined;
    const plannedValues = isObject(plannedCondition) ? entriesOf((plannedCondition as Record<string, unknown>)[plan.expect.conditionKey]) : [];
    const written = target === undefined ? undefined : stringEntries(target)?.map((e) => e.value);
    if (written === undefined || JSON.stringify([...written].sort()) !== JSON.stringify([...plannedValues].sort())) return notEditable;
  } else {
    if (!sameAsPlan(statement, plan.field, entriesOf(planned[plan.field]))) return notEditable;
    target = statement.entries.find((e) => e.key === plan.field)?.value;
  }
  if (target === undefined) return notEditable;

  const replacements = [];
  for (const r of plan.replace) {
    const to = renderAll(r.to);
    if (to === undefined) return notEditable;
    replacements.push({ from: r.from, to });
  }
  const edited = replaceInField(parsed, target, replacements);
  if (!edited.ok) return notEditable;
  return { ok: true, edits: edited.edits.map((e) => ({ ...e, file: file.name })) };
}

/** HCL lines of a nested block; empty when a value is not safe to write between quotes. */
export function hclBlockLines(block: HclBlock, indent: string): string[] {
  const value = (v: string | boolean | string[]): string | undefined => {
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'string') return isHclSafe(v) ? `"${v}"` : undefined;
    return v.every(isHclSafe) ? `[${v.map((s) => `"${s}"`).join(', ')}]` : undefined;
  };
  if (!/^[a-z_]+$/.test(block.name)) return [];
  const lines: string[] = [`${indent}${block.name} {`];
  const width = Math.max(0, ...block.attributes.map((a) => a.name.length));
  for (const a of block.attributes) {
    const text = value(a.value);
    if (text === undefined || !/^[a-z_]+$/.test(a.name)) return [];
    lines.push(`${indent}  ${a.name.padEnd(width)} = ${text}`);
  }
  for (const child of block.children) {
    const inner = hclBlockLines(child, `${indent}  `);
    if (inner.length === 0) return [];
    lines.push(...inner);
  }
  lines.push(`${indent}}`);
  return lines;
}

/** Write lines before the closing brace of a block, which must be on a line of its own (a one-line block is not edited). */
function renderInsert(file: SourceFile, text: string, block: Block, lines: readonly string[]): RenderResult {
  if (lines.length === 0) return notEditable;
  const closeStart = block.end - 1;
  const lineStart = lineStartOf(text, closeStart);
  if (text.slice(lineStart, closeStart).trim() !== '' || lineStart <= block.start) return notEditable;
  const eol = eolOf(text);
  return { ok: true, edits: [{ file: file.name, start: lineStart, end: lineStart, replacement: `${lines.join(eol)}${eol}` }] };
}

function entryOfString(statement: Extract<Value, { kind: 'object' }>, key: string): string | undefined {
  const entry = statement.entries.find((e) => e.key === key)?.value;
  return entry?.kind === 'string' && entry.value !== null ? entry.value : undefined;
}

/** A new resource block written after the block of another resource (a public access block after its bucket). */
function renderAppend(plan: Extract<TextPlan, { kind: 'append-block' }>, file: SourceFile, block: Block): RenderResult {
  if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(plan.name) || !/^[a-z][a-z0-9_]*$/.test(plan.resourceType)) return notEditable;
  const eol = eolOf(file.text);
  const lines: string[] = [`${plan.blockKind ?? 'resource'} "${plan.resourceType}" "${plan.name}" {`];
  for (const attribute of plan.attributes) {
    // A `ref` is an engine-built expression (it may span lines, as a `jsonencode` call does).
    const value =
      typeof attribute.value === 'object'
        ? attribute.value.ref.replace(/\r?\n/g, eol)
        : typeof attribute.value === 'boolean' || typeof attribute.value === 'number'
          ? String(attribute.value)
          : isHclSafe(attribute.value)
            ? `"${attribute.value}"`
            : undefined;
    if (value === undefined || !/^[a-z_]+$/.test(attribute.name)) return notEditable;
    lines.push(`  ${attribute.name} = ${value}`);
  }
  for (const nested of plan.blocks ?? []) {
    const inner = hclBlockLines(nested, '  ');
    if (inner.length === 0) return notEditable;
    lines.push(...inner);
  }
  lines.push('}');
  return { ok: true, edits: [{ file: file.name, start: block.end, end: block.end, replacement: `${eol}${eol}${lines.join(eol)}` }] };
}
/** Edits for all text plans of a proposal. The first plan that cannot be rendered decides the reason. */
export function renderPlans(ctx: RemediationContext, plans: readonly TextPlan[]): RenderResult {
  if (ctx.sourceFiles.length === 0) return { ok: false, reason: 'not-found' };
  const edits: TextEdit[] = [];
  for (const plan of plans) {
    const result = renderOne(ctx, plan);
    if (!result.ok) return result;
    edits.push(...result.edits);
  }
  if (edits.length === 0) return notEditable;
  return overlaps(edits) ? notEditable : { ok: true, edits };
}

export function overlaps(edits: readonly TextEdit[]): boolean {
  const byFile = new Map<string, TextEdit[]>();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const list of byFile.values()) {
    const sortedList = [...list].sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < sortedList.length; i++) if ((sortedList[i] as TextEdit).start < (sortedList[i - 1] as TextEdit).end) return true;
  }
  return false;
}

/** Apply edits to the source files; returns each changed file's text before and after. */
export function applyEdits(files: readonly SourceFile[], edits: readonly TextEdit[]): Array<{ name: string; before: string; after: string }> {
  const out: Array<{ name: string; before: string; after: string }> = [];
  for (const file of files) {
    const mine = edits.filter((e) => e.file === file.name).sort((a, b) => b.start - a.start);
    if (mine.length === 0) continue;
    let after = file.text;
    for (const e of mine) after = after.slice(0, e.start) + e.replacement + after.slice(e.end);
    out.push({ name: file.name, before: file.text, after });
  }
  return out;
}
