/**
 * One-line summary of a `ChangeReport` ("This change opens 1 new entry point and 2 new attack paths, and
 * closes 1 attack path."). Numbers only. No Node-only APIs.
 */
import type { ChangeReport } from '../diff/types';
import { countWord, type Vocabulary } from './vocabulary';

export const NO_CHANGE_TEXT = 'No change to attack paths';

export function summaryLine(report: Pick<ChangeReport, 'counts'>, vocab: Vocabulary): string {
  const c = report.counts;
  const opens: string[] = [];
  if (c.newEntryPoints > 0) opens.push(`${c.newEntryPoints === 1 ? '1 new' : `${c.newEntryPoints} new`} ${c.newEntryPoints === 1 ? vocab.entryPoint[0] : vocab.entryPoint[1]}`);
  if (c.newPaths > 0) opens.push(`${c.newPaths} new ${c.newPaths === 1 ? vocab.attackPath[0] : vocab.attackPath[1]}`);
  if (c.newlyReachableJewels > 0) opens.push(`exposes ${countWord(c.newlyReachableJewels, vocab.crownJewel)}`);
  const closes: string[] = [];
  if (c.closedPaths > 0) closes.push(countWord(c.closedPaths, vocab.attackPath));
  if (c.closedEntryPoints > 0) closes.push(countWord(c.closedEntryPoints, vocab.entryPoint));
  const lead = `This ${vocab.change}`;
  const opensText = opens.join(' and ').replace(/ and exposes /, ', and exposes ');
  const closesText = closes.join(' and ');
  if (opens.length > 0 && closes.length > 0) return `${lead} opens ${opensText}, and closes ${closesText}.`;
  if (opens.length > 0) return `${lead} opens ${opensText}.`;
  if (closes.length > 0) return `${lead} closes ${closesText}.`;
  if (c.silencedSteps > 0 || c.restoredSteps > 0) {
    const parts: string[] = [];
    if (c.silencedSteps > 0) parts.push(`silences ${c.silencedSteps} logged ${c.silencedSteps === 1 ? 'step' : 'steps'}`);
    if (c.restoredSteps > 0) parts.push(`restores logging on ${c.restoredSteps} ${c.restoredSteps === 1 ? 'step' : 'steps'}`);
    return `${lead} ${parts.join(' and ')}.`;
  }
  return NO_CHANGE_TEXT;
}
