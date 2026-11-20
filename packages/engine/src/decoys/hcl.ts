/**
 * HCL text of a JSON-like value, for the `jsonencode(...)` and `tags = { ... }` expressions the decoy generators
 * write. Keys that are not identifiers are quoted. Strings come from validated parameters (no quote, backslash,
 * newline or interpolation start), so JSON quoting is HCL quoting. Pure; no Node-only APIs.
 */
export function hclLiteral(value: unknown, indent = ''): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return 'null';
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && value.length === 1) return `[${hclLiteral(value[0])}]`;
    return `[\n${value.map((v) => `${inner}${hclLiteral(v, inner)}`).join(',\n')}\n${indent}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return '{}';
  const key = (k: string): string => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k));
  return `{\n${keys.map((k) => `${inner}${key(k)} = ${hclLiteral(record[k], inner)}`).join('\n')}\n${indent}}`;
}
/** `jsonencode(<value>)` as a multi-line expression. */
export const jsonencodeExpr = (value: unknown): string => `jsonencode(${hclLiteral(value, '  ')})`;
