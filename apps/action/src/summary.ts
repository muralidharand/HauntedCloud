/** Job summary writer: appends Markdown to the file named by `GITHUB_STEP_SUMMARY`. */
import { appendFileSync } from 'node:fs';

/** Returns false when there is no summary file (running outside GitHub Actions). */
export function writeStepSummary(env: Readonly<Record<string, string | undefined>>, markdown: string): boolean {
  const file = env.GITHUB_STEP_SUMMARY;
  if (file === undefined || file === '') return false;
  appendFileSync(file, `${markdown.trimEnd()}\n`, 'utf8');
  return true;
}
