/**
 * IAM glob matching: `*` matches any run of characters (including none), `?` exactly one.
 * Every other character is literal. No regular expressions are built from input, so a
 * pattern can never change meaning or cause catastrophic backtracking.
 * No Node-only APIs.
 */

export type Tri = 'match' | 'no-match' | 'maybe';

/**
 * Iterative glob match with one backtrack point (the last `*`).
 * Worst case O(pattern length x text length); no exponential behavior.
 * When `fold` is true the comparison ignores case.
 */
export function globMatch(pattern: string, text: string, fold: boolean): boolean {
  const p0 = fold ? pattern.toLowerCase() : pattern;
  const t0 = fold ? text.toLowerCase() : text;
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < t0.length) {
    const pc = p < p0.length ? p0[p] : undefined;
    if (pc !== undefined && pc !== '*' && (pc === '?' || pc === t0[t])) {
      p++;
      t++;
    } else if (pc === '*') {
      star = p++;
      mark = t;
    } else if (star !== -1) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (p < p0.length && p0[p] === '*') p++;
  return p === p0.length;
}

const POLICY_VARIABLE = /\$\{[^}]*\}/g;

/**
 * Tri-state match. A pattern containing a policy variable (`${aws:username}`) cannot be
 * resolved, so it never gives a definite `match`: it is relaxed (each variable becomes `*`)
 * and a successful relaxed match is `maybe`. This includes the escapes `${*}`, `${?}`,
 * `${$}`, which is conservative (they are treated as variables).
 */
export function matchPattern(pattern: string, text: string, fold: boolean): Tri {
  if (pattern.includes('${')) {
    const relaxed = pattern.replace(POLICY_VARIABLE, '*');
    if (relaxed !== pattern) return globMatch(relaxed, text, fold) ? 'maybe' : 'no-match';
  }
  return globMatch(pattern, text, fold) ? 'match' : 'no-match';
}
