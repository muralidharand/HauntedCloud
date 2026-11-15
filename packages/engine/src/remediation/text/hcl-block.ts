/**
 * Resource block locator and small value navigator over the token stream of `lexer.ts`.
 *
 * It finds `resource "<type>" "<name>" { ... }` blocks, the top-level `key = value` attributes inside them, and
 * reads values built from strings, lists and objects (what `jsonencode({...})` policies are made of). It never
 * changes text outside the block it is asked about. Anything it does not recognise is a failure, never a guess.
 *
 * No Node-only APIs.
 */
import { tokenize, lineOf, type Token } from './lexer';

export interface Block {
  /** Index of the `resource` token. */
  first: number;
  /** Index of the opening `{` token and of its matching `}` token. */
  open: number;
  close: number;
  /** Offsets: start of the `resource` keyword, and the end of the closing brace (exclusive). */
  start: number;
  end: number;
  startLine: number;
  endLine: number;
}

export interface Parsed {
  text: string;
  tokens: Token[];
}

export const parse = (text: string): Parsed => ({ text, tokens: tokenize(text) });

const isPunct = (t: Token | undefined, c: string): boolean => t !== undefined && t.kind === 'punct' && t.text === c;

/** Locate the top-level `resource "<type>" "<name>"` blocks of a text (usually zero or one). */
export function locateResourceBlocks(parsed: Parsed, type: string, name: string): Block[] {
  const { text, tokens } = parsed;
  const found: Block[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (t.kind === 'punct' && t.text === '{') depth++;
    else if (t.kind === 'punct' && t.text === '}') depth--;
    else if (depth === 0 && t.kind === 'ident' && t.text === 'resource') {
      const a = tokens[i + 1];
      const b = tokens[i + 2];
      const open = tokens[i + 3];
      if (a?.kind === 'string' && b?.kind === 'string' && a.value === type && b.value === name && isPunct(open, '{')) {
        const close = matchBracket(tokens, i + 3);
        if (close < 0) continue;
        const endToken = tokens[close] as Token;
        found.push({ first: i, open: i + 3, close, start: t.start, end: endToken.end, startLine: lineOf(text, t.start), endLine: lineOf(text, endToken.end - 1) });
      }
    }
  }
  return found;
}

/** Index of the token that closes the bracket opened at `open`, counting only that bracket family; -1 when unbalanced. */
export function matchBracket(tokens: readonly Token[], open: number): number {
  const opener = (tokens[open] as Token).text;
  const closer = opener === '{' ? '}' : opener === '[' ? ']' : ')';
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (t.kind !== 'punct') continue;
    if (t.text === opener) depth++;
    else if (t.text === closer && --depth === 0) return i;
  }
  return -1;
}

export interface Attribute {
  name: string;
  /** Token indexes: the name, and the first and last token of the value. */
  nameToken: number;
  valueFirst: number;
  valueLast: number;
}

/** Top-level `name = value` attributes of a block body (not those of nested blocks), in order. */
export function topLevelAttributes(parsed: Parsed, block: Pick<Block, 'open' | 'close'>): Attribute[] {
  const { text, tokens } = parsed;
  const out: Attribute[] = [];
  let i = block.open + 1;
  while (i < block.close) {
    const t = tokens[i] as Token;
    if ((t.kind === 'ident' || t.kind === 'string') && isPunct(tokens[i + 1], '=')) {
      const valueFirst = i + 2;
      let valueLast = valueFirst;
      let depth = 0;
      let j = valueFirst;
      for (; j < block.close; j++) {
        const u = tokens[j] as Token;
        if (j > valueFirst && depth === 0) {
          const previous = tokens[j - 1] as Token;
          if (text.slice(previous.end, u.start).includes('\n') && !isContinuation(previous, u)) break;
        }
        if (u.kind === 'punct' && (u.text === '{' || u.text === '[' || u.text === '(')) depth++;
        else if (u.kind === 'punct' && (u.text === '}' || u.text === ']' || u.text === ')')) depth--;
        valueLast = j;
      }
      out.push({ name: t.kind === 'string' ? (t.value ?? t.text) : t.text, nameToken: i, valueFirst, valueLast });
      i = valueLast + 1;
    } else if (t.kind === 'punct' && t.text === '{') {
      const close = matchBracket(tokens, i);
      i = close < 0 ? block.close : close + 1;
    } else {
      i++;
    }
  }
  return out;
}

/** A value goes on to the next line only when that line starts with an operator (`? :`, `&&`, `||`, `+`); anything else starts a new attribute. */
function isContinuation(_previous: Token, next: Token): boolean {
  return next.kind === 'other' && /[?&|+/]/.test(next.text);
}

/** Nested blocks `name { ... }` directly inside a block body (for example `ingress` or `metadata_options`), in order. */
export function nestedBlocks(parsed: Parsed, block: Pick<Block, 'open' | 'close'>, name: string): Array<Pick<Block, 'open' | 'close'>> {
  const { tokens } = parsed;
  const out: Array<Pick<Block, 'open' | 'close'>> = [];
  let i = block.open + 1;
  while (i < block.close) {
    const t = tokens[i] as Token;
    if (t.kind === 'punct' && t.text === '{') {
      const close = matchBracket(tokens, i);
      i = close < 0 ? block.close : close + 1;
    } else if (t.kind === 'punct' && (t.text === '[' || t.text === '(')) {
      const close = matchBracket(tokens, i);
      i = close < 0 ? block.close : close + 1;
    } else if (t.kind === 'ident' && t.text === name && isPunct(tokens[i + 1], '{')) {
      const close = matchBracket(tokens, i + 1);
      if (close < 0) break;
      out.push({ open: i + 1, close });
      i = close + 1;
    } else {
      i++;
    }
  }
  return out;
}

/** The single token of an attribute whose value is one token (a string, a number or a bare word), with its text. */
export function scalarOf(parsed: Parsed, attribute: Attribute): { token: Token; text: string } | undefined {
  if (attribute.valueFirst !== attribute.valueLast) return undefined;
  const token = parsed.tokens[attribute.valueFirst];
  if (token === undefined) return undefined;
  if (token.kind === 'string') return token.value === null || token.value === undefined ? undefined : { token, text: token.value };
  return token.kind === 'ident' ? { token, text: token.text } : undefined;
}
export function findAttribute(parsed: Parsed, block: Pick<Block, 'open' | 'close'>, name: string): Attribute | undefined {
  const matches = topLevelAttributes(parsed, block).filter((a) => a.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

// ---------------------------------------------------------------------------
// Values: strings, lists and objects
// ---------------------------------------------------------------------------

export type Value =
  | { kind: 'string'; token: number; value: string | null }
  | { kind: 'list'; open: number; close: number; items: Value[] }
  | { kind: 'object'; open: number; close: number; entries: Array<{ key: string; keyToken: number; value: Value }> }
  | { kind: 'other'; first: number; last: number };

export class ValueParseError extends Error {}

/** Parse the value that starts at token `i`; returns it and the index after it. Throws `ValueParseError` on anything unusual. */
export function parseValue(tokens: readonly Token[], i: number): { value: Value; next: number } {
  const t = tokens[i];
  if (t === undefined) throw new ValueParseError('unexpected end');
  if (t.kind === 'string') return { value: { kind: 'string', token: i, value: t.value ?? null }, next: i + 1 };
  if (isPunct(t, '[')) {
    const close = matchBracket(tokens, i);
    if (close < 0) throw new ValueParseError('unbalanced list');
    const items: Value[] = [];
    let j = i + 1;
    while (j < close) {
      if (isPunct(tokens[j], ',')) {
        j++;
        continue;
      }
      const item = parseValue(tokens, j);
      items.push(item.value);
      j = item.next;
    }
    return { value: { kind: 'list', open: i, close, items }, next: close + 1 };
  }
  if (isPunct(t, '{')) {
    const close = matchBracket(tokens, i);
    if (close < 0) throw new ValueParseError('unbalanced object');
    const entries: Array<{ key: string; keyToken: number; value: Value }> = [];
    let j = i + 1;
    while (j < close) {
      const key = tokens[j] as Token;
      if (isPunct(key, ',')) {
        j++;
        continue;
      }
      if (key.kind !== 'ident' && key.kind !== 'string') throw new ValueParseError(`unexpected ${key.text} in an object`);
      const sep = tokens[j + 1];
      if (!isPunct(sep, '=') && !isPunct(sep, ':')) throw new ValueParseError('object entry without = or :');
      const item = parseValue(tokens, j + 2);
      entries.push({ key: key.kind === 'string' ? (key.value ?? key.text) : key.text, keyToken: j, value: item.value });
      j = item.next;
    }
    return { value: { kind: 'object', open: i, close, entries }, next: close + 1 };
  }
  if (t.kind === 'ident') {
    // a bare word (true, a number, a reference) or a function call
    if (isPunct(tokens[i + 1], '(')) {
      const close = matchBracket(tokens, i + 1);
      if (close < 0) throw new ValueParseError('unbalanced call');
      return { value: { kind: 'other', first: i, last: close }, next: close + 1 };
    }
    return { value: { kind: 'other', first: i, last: i }, next: i + 1 };
  }
  throw new ValueParseError(`unsupported value ${t.text}`);
}

/** Strings of a value written as a string or a list of strings; `undefined` when it is anything else or has an interpolated string. */
export function stringEntries(value: Value): Array<{ token: number; value: string }> | undefined {
  if (value.kind === 'string') return value.value === null ? undefined : [{ token: value.token, value: value.value }];
  if (value.kind === 'list') {
    const out: Array<{ token: number; value: string }> = [];
    for (const item of value.items) {
      if (item.kind !== 'string' || item.value === null) return undefined;
      out.push({ token: item.token, value: item.value });
    }
    return out;
  }
  return undefined;
}

export const entryOf = (object: Extract<Value, { kind: 'object' }>, key: string): Value | undefined => {
  const matches = object.entries.filter((e) => e.key === key);
  return matches.length === 1 ? matches[0]?.value : undefined;
};

/** `locateResourceBlock` over several files: the single match, or the reason there is none. */
export function locateResourceBlock(
  files: ReadonlyArray<{ name: string; text: string }>,
  address: string,
): { ok: true; file: { name: string; text: string }; parsed: Parsed; block: Block } | { ok: false; reason: 'module' | 'indexed' | 'not-found' | 'ambiguous' } {
  if (address.startsWith('module.')) return { ok: false, reason: 'module' };
  if (address.includes('[')) return { ok: false, reason: 'indexed' };
  const dot = address.indexOf('.');
  if (dot < 0) return { ok: false, reason: 'not-found' };
  const type = address.slice(0, dot);
  const name = address.slice(dot + 1);
  const matches: Array<{ file: { name: string; text: string }; parsed: Parsed; block: Block }> = [];
  for (const file of files) {
    const parsed = parse(file.text);
    for (const block of locateResourceBlocks(parsed, type, name)) matches.push({ file, parsed, block });
  }
  if (matches.length === 0) return { ok: false, reason: 'not-found' };
  if (matches.length > 1) return { ok: false, reason: 'ambiguous' };
  const only = matches[0] as (typeof matches)[number];
  const attributes = topLevelAttributes(only.parsed, only.block).map((a) => a.name);
  if (attributes.includes('count') || attributes.includes('for_each')) return { ok: false, reason: 'indexed' };
  return { ok: true, ...only };
}
