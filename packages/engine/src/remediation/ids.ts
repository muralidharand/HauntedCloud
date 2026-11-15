/**
 * Stable ids and digests for the remediation loop. No crypto API (it is not available in every
 * runtime): FNV-1a over a canonical string, in two passes with different offset bases so the result
 * has 64 bits. Not a security boundary: it only has to change when its input changes.
 *
 * No Node-only APIs.
 */

const FNV_PRIME = 0x01000193;

function fnv1a(text: string, offsetBasis: number): number {
  let hash = offsetBasis >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash >>> 0;
}

const hex8 = (n: number): string => n.toString(16).padStart(8, '0');

/** 16 hex characters from two FNV-1a passes. */
export function hash64(text: string): string {
  return hex8(fnv1a(text, 0x811c9dc5)) + hex8(fnv1a(text, 0x9e3779b9));
}

/** JSON with object keys sorted, so equal values give equal text whatever their key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) sorted[key] = (v as Record<string, unknown>)[key];
      return sorted;
    }
    return v;
  });
}

/** Id of a proposal: the edit site only (generator, target, attribute, statement, detail), never the parameter values. */
export function proposalId(parts: ReadonlyArray<string | number | undefined>): string {
  return `fx-${hash64(parts.map((p) => (p === undefined ? '' : String(p))).join('\u0000'))}`;
}
