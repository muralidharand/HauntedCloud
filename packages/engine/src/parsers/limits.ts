/**
 * Input guards. Parsers never throw on data: oversized, too deep or malformed input
 * becomes a message the caller turns into an error Diagnostic.
 * No Node-only APIs.
 */
export interface InputLimits {
  /** Maximum characters of a JSON string. */
  maxChars: number;
  /** Maximum nesting depth of arrays/objects. */
  maxDepth: number;
}

/**
 * Maximum size of one input file: 20 MB. The single definition of the limit; the web app reads
 * this constant to refuse an oversized upload before reading it. Applied as a character limit
 * on the JSON text (a UTF-8 file has at least as many bytes as characters).
 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const DEFAULT_LIMITS: Readonly<InputLimits> = {
  maxChars: MAX_FILE_BYTES,
  maxDepth: 100,
};

export type SafeParseResult = { ok: true; value: unknown } | { ok: false; message: string };

/** Nesting depth of a JSON text, computed without recursion and without parsing. */
function textDepthExceeds(text: string, maxDepth: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c /* \ */) i++;
      else if (c === 0x22 /* " */) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x5b /* [ */ || c === 0x7b /* { */) {
      depth++;
      if (depth > maxDepth) return true;
    } else if (c === 0x5d /* ] */ || c === 0x7d /* } */) {
      depth--;
    }
  }
  return false;
}

/** True when a parsed value is nested deeper than `maxDepth` (iterative; terminates on cycles). */
function valueDepthExceeds(value: unknown, maxDepth: number): boolean {
  const stack: Array<{ v: unknown; d: number }> = [{ v: value, d: 0 }];
  while (stack.length > 0) {
    const { v, d } = stack.pop() as { v: unknown; d: number };
    if (typeof v !== 'object' || v === null) continue;
    if (d + 1 > maxDepth) return true;
    for (const child of Array.isArray(v) ? v : Object.values(v)) stack.push({ v: child, d: d + 1 });
  }
  return false;
}

/**
 * Parse JSON text, or accept an already-parsed value, enforcing the limits.
 * Never throws.
 */
export function safeJsonParse(content: unknown, limits: Partial<InputLimits> = {}): SafeParseResult {
  const { maxChars, maxDepth } = { ...DEFAULT_LIMITS, ...limits };

  if (typeof content === 'string') {
    if (content.length > maxChars) {
      return { ok: false, message: `input is larger than the limit of ${maxChars} characters` };
    }
    if (textDepthExceeds(content, maxDepth)) {
      return { ok: false, message: `input is nested deeper than the limit of ${maxDepth} levels` };
    }
    try {
      return { ok: true, value: JSON.parse(content) as unknown };
    } catch (err) {
      return { ok: false, message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  if (typeof content === 'object' && content !== null) {
    try {
      if (valueDepthExceeds(content, maxDepth)) {
        return { ok: false, message: `input is nested deeper than the limit of ${maxDepth} levels` };
      }
    } catch {
      return { ok: false, message: 'input could not be inspected' };
    }
    return { ok: true, value: content };
  }

  return { ok: false, message: 'input must be a JSON string or an object' };
}
