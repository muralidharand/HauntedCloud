/**
 * Unified diff of whole files: Myers line diff, 3 lines of context, hunks merged when their context touches.
 * A line keeps its own line ending (`\r` stays in the line), so CRLF files produce CRLF diff lines.
 *
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';

export const DIFF_CONTEXT = 3;

interface Lines {
  lines: string[];
  /** The file ends with a line break (so the last line is complete). */
  complete: boolean;
}

function split(text: string): Lines {
  if (text === '') return { lines: [], complete: true };
  const parts = text.split('\n');
  const complete = parts[parts.length - 1] === '';
  if (complete) parts.pop();
  return { lines: parts, complete };
}

type Op = { kind: ' ' | '-' | '+'; line: string };

/** Myers O(ND) shortest edit script between two line lists (after the common prefix and suffix are removed). */
function myers(a: readonly string[], b: readonly string[]): Op[] {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const A = a.slice(prefix, a.length - suffix);
  const B = b.slice(prefix, b.length - suffix);
  const ops: Op[] = a.slice(0, prefix).map((line) => ({ kind: ' ', line }));
  const n = A.length;
  const m = B.length;
  if (n === 0 || m === 0) {
    for (const line of A) ops.push({ kind: '-', line });
    for (const line of B) ops.push({ kind: '+', line });
  } else {
    const max = n + m;
    const offset = max;
    let v = new Array<number>(2 * max + 2).fill(0);
    const trace: number[][] = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice());
      const next = v.slice();
      for (let k = -d; k <= d; k += 2) {
        let x: number;
        if (k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number))) x = v[offset + k + 1] as number;
        else x = (v[offset + k - 1] as number) + 1;
        let y = x - k;
        while (x < n && y < m && A[x] === B[y]) {
          x++;
          y++;
        }
        next[offset + k] = x;
        if (x >= n && y >= m) {
          found = d;
          break;
        }
      }
      v = next;
    }
    // walk back
    const script: Op[] = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
      const vd = trace[d] as number[];
      const k = x - y;
      const down = k === -d || (k !== d && (vd[offset + k - 1] as number) < (vd[offset + k + 1] as number));
      const previousK = down ? k + 1 : k - 1;
      const previousX = vd[offset + previousK] as number;
      const previousY = previousX - previousK;
      while (x > previousX && y > previousY) {
        script.push({ kind: ' ', line: A[x - 1] as string });
        x--;
        y--;
      }
      if (down) script.push({ kind: '+', line: B[y - 1] as string });
      else script.push({ kind: '-', line: A[x - 1] as string });
      x = previousX;
      y = previousY;
    }
    while (x > 0 && y > 0) {
      script.push({ kind: ' ', line: A[x - 1] as string });
      x--;
      y--;
    }
    ops.push(...script.reverse());
  }
  for (const line of a.slice(a.length - suffix)) ops.push({ kind: ' ', line });
  return ops;
}

export interface FileChange {
  name: string;
  before: string;
  after: string;
}

/** The hunks of one file as diff text (without the `---`/`+++` header); empty when nothing changed. */
function hunks(before: Lines, after: Lines): string {
  const ops = myers(before.lines, after.lines);
  // positions in the old and new file for every op
  const meta = ops.map(() => ({ oldLine: 0, newLine: 0 }));
  let oldLine = 1;
  let newLine = 1;
  ops.forEach((op, i) => {
    meta[i] = { oldLine, newLine };
    if (op.kind !== '+') oldLine++;
    if (op.kind !== '-') newLine++;
  });
  const changed: number[] = [];
  ops.forEach((op, i) => {
    if (op.kind !== ' ') changed.push(i);
  });
  if (changed.length === 0) return '';

  const ranges: Array<[number, number]> = [];
  for (const index of changed) {
    const from = Math.max(0, index - DIFF_CONTEXT);
    const to = Math.min(ops.length - 1, index + DIFF_CONTEXT);
    const last = ranges[ranges.length - 1];
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  }

  const lastOld = before.lines.length;
  const lastNew = after.lines.length;
  const out: string[] = [];
  for (const [from, to] of ranges) {
    const slice = ops.slice(from, to + 1);
    const oldCount = slice.filter((o) => o.kind !== '+').length;
    const newCount = slice.filter((o) => o.kind !== '-').length;
    const first = meta[from] as { oldLine: number; newLine: number };
    const oldStart = oldCount === 0 ? first.oldLine - 1 : first.oldLine;
    const newStart = newCount === 0 ? first.newLine - 1 : first.newLine;
    out.push(`@@ -${String(oldStart)},${String(oldCount)} +${String(newStart)},${String(newCount)} @@\n`);
    let o = first.oldLine;
    let nn = first.newLine;
    for (const op of slice) {
      out.push(`${op.kind}${op.line}\n`);
      const isLastOld = op.kind !== '+' && o === lastOld;
      const isLastNew = op.kind !== '-' && nn === lastNew;
      if ((isLastOld && !before.complete && op.kind !== '+') || (isLastNew && !after.complete && op.kind !== '-')) out.push('\\ No newline at end of file\n');
      if (op.kind !== '+') o++;
      if (op.kind !== '-') nn++;
    }
  }
  return out.join('');
}

/** Unified diff of changed files, sorted by file name. Returns '' when nothing changed. */
export function renderUnifiedDiff(files: readonly FileChange[]): string {
  const out: string[] = [];
  for (const file of [...files].sort((a, b) => compareStrings(a.name, b.name))) {
    if (file.before === file.after) continue;
    const body = hunks(split(file.before), split(file.after));
    if (body === '') continue;
    out.push(`--- a/${file.name}\n+++ b/${file.name}\n${body}`);
  }
  return out.join('');
}
