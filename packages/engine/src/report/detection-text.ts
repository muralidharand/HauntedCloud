/** Detection wording shared by the human, markdown and SARIF outputs. No Node-only APIs. */
import type { PathChange } from '../diff/types';

/** "first seen at step 3 of 4", "never logged" or "visibility unknown". */
export function detectionText(d: PathChange['detection']): string {
  if (d === null) return 'visibility unknown';
  if (d.firstLoggedStep !== null) return `first seen at step ${d.firstLoggedStep} of ${d.stepCount}`;
  if (d.label === 'visibility unknown') return 'visibility unknown';
  return 'never logged';
}
