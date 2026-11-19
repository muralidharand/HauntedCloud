import { UsageError } from './exit-codes';

export type Format = 'human' | 'json' | 'markdown' | 'sarif';

/** At most one of `--json`, `--markdown`, `--sarif`; two of them is a usage error. */
export function parseFormat(flags: { json?: boolean; markdown?: boolean; sarif?: boolean }): Format {
  const chosen: Format[] = [];
  if (flags.json === true) chosen.push('json');
  if (flags.markdown === true) chosen.push('markdown');
  if (flags.sarif === true) chosen.push('sarif');
  if (chosen.length > 1) throw new UsageError(`Use at most one of --json, --markdown and --sarif (got ${chosen.map((c) => `--${c}`).join(' and ')}).`);
  return chosen[0] ?? 'human';
}
