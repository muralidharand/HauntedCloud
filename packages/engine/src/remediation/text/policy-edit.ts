/**
 * Edits inside an IAM policy written as `policy = jsonencode({ ... })`: find the statement by its index in the
 * `Statement` list, check it holds what the edge source says it holds, and replace string entries of one field.
 * Every check fails closed: a failed check is `not-editable`, never an edit.
 *
 * Not supported (reported as not-editable): variables, `data.aws_iam_policy_document`, other functions, a policy
 * held in a heredoc, interpolated strings.
 *
 * No Node-only APIs.
 */
import { entryOf, findAttribute, parseValue, stringEntries, ValueParseError, type Block, type Parsed, type Value } from './hcl-block';
import { eolOf, indentOf, lineStartOf, type Token } from './lexer';

export interface TextEdit {
  file: string;
  start: number;
  end: number;
  replacement: string;
}

export type EditResult = { ok: true; edits: Omit<TextEdit, 'file'>[] } | { ok: false };
const fail: EditResult = { ok: false };

type ObjectValue = Extract<Value, { kind: 'object' }>;

export interface PolicyDocument {
  statements: ObjectValue[];
}

/** The statements of the `jsonencode({...})` document held by `attribute`, in document order. */
export function locatePolicy(parsed: Parsed, block: Block, attribute: string): PolicyDocument | undefined {
  const attr = findAttribute(parsed, block, attribute);
  if (attr === undefined) return undefined;
  const { tokens } = parsed;
  const call = tokens[attr.valueFirst];
  if (call?.kind !== 'ident' || call.text !== 'jsonencode' || tokens[attr.valueFirst + 1]?.text !== '(') return undefined;
  try {
    const root = parseValue(tokens, attr.valueFirst + 2).value;
    if (root.kind !== 'object') return undefined;
    const list = entryOf(root, 'Statement');
    if (list === undefined) return undefined;
    const items = list.kind === 'list' ? list.items : [list];
    if (!items.every((i): i is ObjectValue => i.kind === 'object')) return undefined;
    return { statements: items };
  } catch (error) {
    if (error instanceof ValueParseError) return undefined;
    throw error;
  }
}

const sorted = (items: readonly string[]): string => JSON.stringify([...items].sort());

/** What the text says a statement field holds (`undefined` when it is not made of plain strings). */
export function fieldStrings(statement: ObjectValue, field: string): string[] | undefined {
  const value = entryOf(statement, field);
  if (value === undefined) return undefined;
  return stringEntries(value)?.map((e) => e.value);
}

/** Does the statement hold the field's expected content: the same strings as the plan's raw statement? */
export function sameAsPlan(statement: ObjectValue, field: string, planned: readonly string[]): boolean {
  const written = fieldStrings(statement, field);
  return written !== undefined && sorted(written) === sorted(planned);
}

/** Find a condition value `Condition = { <operator> = { <key> = value } }` by key (any operator). */
export function conditionValue(statement: ObjectValue, path: readonly string[]): Value | undefined {
  const condition = entryOf(statement, 'Condition');
  if (condition?.kind !== 'object') return undefined;
  const [operator, key] = path;
  if (operator === undefined || key === undefined) return undefined;
  const block = entryOf(condition, operator);
  return block?.kind === 'object' ? entryOf(block, key) : undefined;
}

export interface Replacement {
  from: string;
  /** Already rendered HCL expressions (`"text"` or a bare reference). */
  to: string[];
}

/**
 * Replace string entries of a field value (a string or a list of strings). Each `from` must occur exactly once.
 * The result keeps the form: a string stays a string while it has one entry, a list stays a list; a string that
 * gets several entries becomes a list written on several lines.
 */
export function replaceInField(parsed: Parsed, value: Value, replacements: readonly Replacement[]): EditResult {
  const { text, tokens } = parsed;
  const entries = stringEntries(value);
  if (entries === undefined) return fail;
  for (const r of replacements) if (entries.filter((e) => e.value === r.from).length !== 1) return fail;

  const eol = eolOf(text);
  const removed = new Set(replacements.filter((r) => r.to.length === 0).map((r) => r.from));
  const byFrom = new Map(replacements.map((r) => [r.from, r.to]));
  const finalCount = entries.filter((e) => !removed.has(e.value)).length + replacements.reduce((n, r) => n + r.to.length, 0);
  if (finalCount === 0) return fail;

  if (value.kind === 'string') {
    const only = replacements[0];
    if (replacements.length !== 1 || only === undefined) return fail;
    const token = tokens[value.token] as Token;
    if (only.to.length === 1) return { ok: true, edits: [{ start: token.start, end: token.end, replacement: only.to[0] as string }] };
    const indent = indentOf(text, token.start);
    const inner = `${indent}  `;
    const list = `[${eol}${only.to.map((expr) => `${inner}${expr}`).join(`,${eol}`)}${eol}${indent}]`;
    return { ok: true, edits: [{ start: token.start, end: token.end, replacement: list }] };
  }

  if (value.kind !== 'list') return fail;
  const listOpen = tokens[value.open] as Token;
  const listClose = tokens[value.close] as Token;
  const multiline = text.slice(listOpen.end, listClose.start).includes('\n');
  const edits: Omit<TextEdit, 'file'>[] = [];
  for (const entry of entries) {
    const to = byFrom.get(entry.value);
    if (to === undefined) continue;
    const token = tokens[entry.token] as Token;
    if (to.length > 0) {
      const separator = multiline ? `,${eol}${indentOf(text, token.start)}` : ', ';
      edits.push({ start: token.start, end: token.end, replacement: to.join(separator) });
      continue;
    }
    // remove the entry together with one neighbouring comma and the whitespace before the next entry
    const index = value.items.findIndex((item) => item.kind === 'string' && item.token === entry.token);
    const nextItem = value.items[index + 1];
    const previousItem = value.items[index - 1];
    const afterComma = tokens[entry.token + 1];
    if (afterComma?.text === ',' && nextItem !== undefined) {
      const nextStart = (tokens[nextItem.kind === 'string' ? nextItem.token : 0] as Token).start;
      const from = multiline ? lineStartOf(text, token.start) : token.start;
      edits.push({ start: from, end: multiline ? lineStartOf(text, nextStart) : nextStart, replacement: '' });
    } else if (previousItem !== undefined && previousItem.kind === 'string') {
      const previousToken = tokens[previousItem.token] as Token;
      edits.push({ start: previousToken.end, end: afterComma?.text === ',' ? afterComma.end : token.end, replacement: '' });
    } else return fail;
  }
  return { ok: true, edits };
}
