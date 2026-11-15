/**
 * A small unified-diff applier for tests: applies the hunks of one file and checks every context and removed
 * line against the original, so a diff that does not apply cleanly fails loudly.
 */
export function applyUnifiedDiff(before: string, diff: string, name: string): string {
  const lines = diff.split('\n');
  const start = lines.findIndex((l) => l === `--- a/${name}`);
  if (start < 0) throw new Error(`no diff for ${name}`);
  if (lines[start + 1] !== `+++ b/${name}`) throw new Error('missing +++ header');

  const original = before.split('\n');
  const trailing = original[original.length - 1] === '' ? (original.pop(), true) : false;
  const out: string[] = [];
  let at = 0; // index into original
  let i = start + 2;
  while (i < lines.length && !lines[i]?.startsWith('--- a/')) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[i] ?? '');
    if (header === null) {
      if ((lines[i] ?? '') === '' || (lines[i] ?? '').startsWith('\\')) {
        i++;
        continue;
      }
      throw new Error(`unexpected line in diff: ${lines[i]}`);
    }
    const oldStart = Number(header[1]);
    const oldCount = Number(header[2]);
    const newCount = Number(header[4]);
    const target = oldCount === 0 ? oldStart : oldStart - 1;
    while (at < target) out.push(original[at++] as string);
    let seenOld = 0;
    let seenNew = 0;
    i++;
    while (i < lines.length && (seenOld < oldCount || seenNew < newCount)) {
      const line = lines[i] as string;
      if (line.startsWith('\\')) {
        i++;
        continue;
      }
      const kind = line[0];
      const text = line.slice(1);
      if (kind === ' ' || kind === '-') {
        if (original[at] !== text) throw new Error(`diff does not apply: expected ${JSON.stringify(original[at])} at line ${String(at + 1)}, the diff has ${JSON.stringify(text)}`);
        if (kind === ' ') out.push(text);
        at++;
        seenOld++;
        if (kind === ' ') seenNew++;
      } else if (kind === '+') {
        out.push(text);
        seenNew++;
      } else throw new Error(`bad diff line: ${line}`);
      i++;
    }
  }
  while (at < original.length) out.push(original[at++] as string);
  return out.join('\n') + (trailing ? '\n' : '');
}
