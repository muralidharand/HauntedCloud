/**
 * A small HCL-aware scanner: it finds where strings, comments and heredocs are, so that brace counting and
 * attribute lookup never look inside them. It is NOT an HCL parser: it knows no grammar beyond what the
 * remediation editors need (resource blocks, `key = value` lines, nested blocks, lists and objects).
 *
 * No Node-only APIs.
 */

export type TokenKind = 'ident' | 'punct' | 'string' | 'heredoc' | 'other';

export interface Token {
  kind: TokenKind;
  /** Offsets into the original text; `end` is exclusive. */
  start: number;
  end: number;
  /** The token text as written (a string keeps its quotes). */
  text: string;
  /** For a string: the text between the quotes when it has no escape and no interpolation, else `null`. */
  value?: string | null;
}

const PUNCT = new Set(['{', '}', '[', ']', '(', ')', '=', ',', ':']);
const IDENT_CHAR = /[A-Za-z0-9_.\-*]/;

/** End offset (exclusive) of the string starting at `start` (a double quote), skipping `${ ... }` and `%{ ... }` templates. */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '"') return i + 1;
    if ((c === '$' || c === '%') && text[i + 1] === c && text[i + 2] === '{') {
      i += 3; // `$${` and `%%{` are literal text
      continue;
    }
    if ((c === '$' || c === '%') && text[i + 1] === '{') {
      i = templateEnd(text, i + 2);
      continue;
    }
    i++;
  }
  return text.length;
}

/** End offset (exclusive) of a template sequence whose body starts at `from`, after the opening `${`. */
function templateEnd(text: string, from: number): number {
  let depth = 1;
  let i = from;
  while (i < text.length && depth > 0) {
    const c = text[i];
    if (c === '"') {
      i = stringEnd(text, i);
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    i++;
  }
  return i;
}

const HEREDOC_START = /^<<(-?)([A-Za-z_][A-Za-z0-9_]*)\r?\n/;

/** Token stream of an HCL text. Comments and whitespace are skipped. Never throws. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i] as string;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
    } else if (c === '#' || (c === '/' && text[i + 1] === '/')) {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close < 0 ? n : close + 2;
    } else if (c === '"') {
      const end = stringEnd(text, i);
      const raw = text.slice(i, end);
      const inner = raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1) : null;
      const plain = inner !== null && !inner.includes('\\') && !inner.includes('${') && !inner.includes('%{');
      tokens.push({ kind: 'string', start: i, end, text: raw, value: plain ? inner : null });
      i = end;
    } else if (c === '<' && text[i + 1] === '<') {
      const head = HEREDOC_START.exec(text.slice(i, i + 200));
      if (head === null) {
        tokens.push({ kind: 'other', start: i, end: i + 1, text: c });
        i++;
        continue;
      }
      const dash = head[1] === '-';
      const id = head[2] as string;
      let lineStart = i + head[0].length;
      let end = n;
      while (lineStart <= n) {
        let lineEnd = text.indexOf('\n', lineStart);
        if (lineEnd < 0) lineEnd = n;
        const line = text.slice(lineStart, lineEnd).replace(/\r$/, '');
        if ((dash ? line.trim() : line) === id) {
          end = lineEnd;
          break;
        }
        if (lineEnd >= n) break;
        lineStart = lineEnd + 1;
      }
      tokens.push({ kind: 'heredoc', start: i, end, text: text.slice(i, end) });
      i = end;
    } else if (PUNCT.has(c)) {
      tokens.push({ kind: 'punct', start: i, end: i + 1, text: c });
      i++;
    } else if (IDENT_CHAR.test(c)) {
      let j = i + 1;
      while (j < n && IDENT_CHAR.test(text[j] as string)) j++;
      tokens.push({ kind: 'ident', start: i, end: j, text: text.slice(i, j) });
      i = j;
    } else {
      tokens.push({ kind: 'other', start: i, end: i + 1, text: c });
      i++;
    }
  }
  return tokens;
}

/** 1-based line number of an offset. */
export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** Offset of the first character of the line that holds `offset`. */
export function lineStartOf(text: string, offset: number): number {
  const at = text.lastIndexOf('\n', offset - 1);
  return at < 0 ? 0 : at + 1;
}

/** The leading whitespace of the line that holds `offset`. */
export function indentOf(text: string, offset: number): string {
  const start = lineStartOf(text, offset);
  const match = /^[ \t]*/.exec(text.slice(start));
  return match === null ? '' : match[0];
}

/** The line ending the file uses (the first one found; `\n` when the file has no line break). */
export function eolOf(text: string): string {
  const at = text.indexOf('\n');
  return at > 0 && text[at - 1] === '\r' ? '\r\n' : '\n';
}
