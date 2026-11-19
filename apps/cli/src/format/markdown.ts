/** Markdown for `haunted scan --markdown`: the same table and diagram renderers the PR comment uses. */
import {
  detectionText,
  escapeMarkdown,
  filterByMinRisk,
  hiddenText,
  pathLabels,
  renderMermaid,
  type AnalyzedScanResult,
} from '@hauntedcloud/engine';
import type { FixView } from './fixes';
import { pathChangeOf, rankedPaths } from './paths';

export interface MarkdownScanInput {
  file: string;
  scan: AnalyzedScanResult;
  fixes: FixView;
  top: number;
  minRisk?: number;
  version: string;
}

export function renderMarkdownScan(input: MarkdownScanInput): string {
  const { scan } = input;
  const { shown, hidden } = filterByMinRisk(rankedPaths(scan), input.minRisk);
  const changes = shown.slice(0, input.top).map(({ i }) => pathChangeOf(scan, i));
  const out: string[] = ['## Attack path scan', ''];
  out.push(`${escapeMarkdown(input.file)}: ${scan.entryPoints.length} entry points, ${scan.attackPaths.length} attack paths.`, '');
  if (scan.attackPaths.length === 0) out.push('No attack path from the internet to a crown jewel.', '');
  if (changes.length > 0) {
    out.push('| Severity | Risk | Path | Detection |', '|---|---|---|---|');
    for (const c of changes) {
      out.push(`| ${c.severity} | ${c.path.risk.score} | ${pathLabels(c.path.nodes).map(escapeMarkdown).join(' → ')} | ${escapeMarkdown(detectionText(c.detection))} |`);
    }
    out.push('');
    if (shown.length > changes.length) out.push(`${shown.length - changes.length} more not shown (use --top).`, '');
  }
  if (input.minRisk !== undefined && hidden.length > 0) out.push(hiddenText(hidden.length, input.minRisk), '');
  if (changes.length > 0) {
    const m = renderMermaid(changes);
    out.push('```mermaid', m.source, '```', '');
    if (m.note !== '') out.push(m.note, '');
  }
  const text = [input.fixes.diff, input.fixes.snippets].filter((t): t is string => t !== null).join('\n');
  if (text !== '') {
    out.push('### Suggested fixes', '', `<details><summary>Minimal fix set (cost ${scan.minimalFixSet.cost})</summary>`, '');
    for (const need of input.fixes.needs) out.push(`Needs a value: ${escapeMarkdown(need)}`, '');
    out.push('````diff', text.trimEnd(), '````', '', '</details>', '');
  }
  out.push(`<sub>haunted ${escapeMarkdown(input.version)}</sub>`);
  return `${out.join('\n')}\n`;
}

