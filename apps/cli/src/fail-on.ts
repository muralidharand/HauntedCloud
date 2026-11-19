import { FAIL_ON_VALUES, type FailOn } from '@hauntedcloud/engine';
import { UsageError } from './exit-codes';

export type Command = 'scan' | 'diff';

/** `--fail-on`: default `new-path` for `diff`, `never` for `scan`; `scan` rejects `new-path` (it has no base). */
export function parseFailOn(value: string | undefined, command: Command): FailOn {
  if (value === undefined) return command === 'diff' ? 'new-path' : 'never';
  const found = FAIL_ON_VALUES.find((v) => v === value);
  if (found === undefined) throw new UsageError(`Unknown --fail-on value "${value}". Valid values: ${FAIL_ON_VALUES.join(', ')}.`);
  if (found === 'new-path' && command === 'scan') {
    throw new UsageError('--fail-on new-path needs a base plan, so it only works with "haunted diff". For scan use critical, high or never.');
  }
  return found;
}
