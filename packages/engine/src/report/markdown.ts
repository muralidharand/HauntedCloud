/**
 * `renderComment`: the PR comment body (also `--markdown`). A pure function of the `ChangeReport` and the options.
 * Cut order when over `COMMENT_MAX_CHARS`: fix sections, table rows, the diagram, detection lines. The marker,
 * heading and summary line are never cut. No Node-only APIs.
 */
import { filterByMinRisk, hiddenText } from './min-risk';
import type { ChangeReport, PathChange } from '../diff/types';
import { COMMENT_MARKER, COMMENT_MAX_CHARS } from './comment';
import { detectionText } from './detection-text';
import { nodeLabel, pathLabels } from './labels';
import { renderMermaid } from './mermaid';
import { summaryLine } from './summary';
import { PLAIN_VOCABULARY, type Vocabulary } from './vocabulary';

export interface FixSection {
  title: string;
  /** Markdown, already rendered by the caller (a fenced diff or snippet). */
  body: string;
}

export interface CommentOptions {
  vocabulary?: Vocabulary;
  /** Rendered fix sections, shown as collapsed `<details>`. */
  fixes?: readonly FixSection[];
  /** `--min-risk`: paths below it are left out and counted in a line under the table. */
  minRisk?: number;
  /** Put the marker on the first line (default true; `--no-marker` turns it off). */
  marker?: boolean;
  /** Engine version for the footer; no footer when absent. */
  version?: string;
}

/** Escape text for a Markdown table cell or list item. */
export function escapeMarkdown(text: string): string {
  let out = '';
  for (const ch of text.replace(/\r\n|\r|\n/g, ' ')) {
    switch (ch) {
      case '\\': case '|': case '`': case '*': case '~': case '$': case '{': case '}': case '[': case ']':
        out += `\\${ch}`;
        break;
      case '<': out += '&lt;'; break;
      case '>': out += '&gt;'; break;
      case '&': out += '&amp;'; break;
      case '"': out += '&quot;'; break;
      default: out += ch;
    }
  }
  // Underscores that could open or close emphasis (not between two letters or digits).
  return out.replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, '\\_');
}

const pathText = (p: PathChange): string => pathLabels(p.path.nodes).map(escapeMarkdown).join(' → ');

function row(status: string, p: PathChange): string {
  return `| ${status} | ${p.severity} | ${p.path.risk.score} | ${pathText(p)} | ${escapeMarkdown(detectionText(p.detection))} |`;
}

const TABLE_HEAD = ['| | Severity | Risk | Path | Detection |', '|---|---|---|---|---|'];

export function renderComment(report: ChangeReport, options: CommentOptions = {}): string {
  const vocab = options.vocabulary ?? PLAIN_VOCABULARY;
  const fixes = options.fixes ?? [];
  const newShown = filterByMinRisk(report.newPaths.map((p) => ({ ...p, risk: p.path.risk })), options.minRisk);
  const closedShown = filterByMinRisk(report.closedPaths.map((p) => ({ ...p, risk: p.path.risk })), options.minRisk);
  const hidden = newShown.hidden.length + closedShown.hidden.length;
  const rows = [...newShown.shown.map((p) => ({ s: 'New', p })), ...closedShown.shown.map((p) => ({ s: 'Closed', p }))];
  const hiddenLine = options.minRisk === undefined ? '' : hiddenText(hidden, options.minRisk);
  const detection = [
    ...report.silencedSteps.map((s) => ({ s, text: 'became silent' })),
    ...report.restoredSteps.map((s) => ({ s, text: 'is logged again' })),
  ].map(({ s, text }) => {
    const where = s.evidence.line >= 1 ? ` (${escapeMarkdown(s.evidence.file)}:${s.evidence.line})` : s.evidence.file === '' ? '' : ` (${escapeMarkdown(s.evidence.file)})`;
    return `- ${escapeMarkdown(s.from)} → ${escapeMarkdown(s.to)} (${escapeMarkdown(s.kind)}) ${text}${where}`;
  });

  const build = (fixCount: number, rowCount: number, diagram: boolean, detectionCount: number): string => {
    const out: string[] = [];
    if (options.marker !== false) out.push(COMMENT_MARKER);
    out.push('## Attack path check', summaryLine(report, vocab));
    if (report.newlyReachableJewels.length > 0) {
      out.push('', `New ${vocab.crownJewel[1]} at risk: ${report.newlyReachableJewels.map((j) => escapeMarkdown(nodeLabel(j))).join(', ')}`);
    }
    out.push('');
    if (rows.length > 0) {
      out.push(...TABLE_HEAD);
      for (const r of rows.slice(0, rowCount)) out.push(row(r.s, r.p));
      if (rowCount < rows.length) out.push('', `${rows.length - rowCount} more not shown; see the SARIF or job log.`);
      out.push('');
    }
    if (hiddenLine !== '') out.push(hiddenLine, '');
    if (diagram && newShown.shown.length > 0) {
      const m = renderMermaid(newShown.shown);
      out.push('```mermaid', m.source, '```', '');
      if (m.note !== '') out.push(m.note, '');
    }
    if (fixes.length > 0) {
      out.push('### Suggested fixes', '');
      for (const f of fixes.slice(0, fixCount)) {
        out.push(`<details><summary>${escapeMarkdown(f.title)}</summary>`, '', f.body, '', '</details>', '');
      }
      if (fixCount < fixes.length) out.push(`${fixes.length - fixCount} more fixes not shown; see the job log.`, '');
    }
    if (detection.length > 0) {
      out.push('### Detection changes', '', ...detection.slice(0, detectionCount));
      if (detectionCount < detection.length) out.push(`- ${detection.length - detectionCount} more not shown`);
      out.push('');
    }
    if (options.version !== undefined) out.push(`<sub>haunted ${escapeMarkdown(options.version)}</sub>`);
    return `${out.join('\n').trimEnd()}\n`;
  };

  /** Largest n in [0, max] with a short enough body, or -1 when even 0 is too long. */
  const largest = (max: number, make: (n: number) => string): number => {
    if (make(0).length > COMMENT_MAX_CHARS) return -1;
    let lo = 0;
    let hi = max;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (make(mid).length <= COMMENT_MAX_CHARS) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  let fixCount = fixes.length;
  let rowCount = rows.length;
  let diagram = true;
  let detectionCount = detection.length;
  if (build(fixCount, rowCount, diagram, detectionCount).length > COMMENT_MAX_CHARS) {
    fixCount = Math.max(0, largest(fixes.length, (n) => build(n, rowCount, diagram, detectionCount)));
    if (build(fixCount, rowCount, diagram, detectionCount).length > COMMENT_MAX_CHARS) {
      rowCount = Math.max(0, largest(rows.length, (n) => build(fixCount, n, diagram, detectionCount)));
      if (build(fixCount, rowCount, diagram, detectionCount).length > COMMENT_MAX_CHARS) {
        diagram = false;
        if (build(fixCount, rowCount, diagram, detectionCount).length > COMMENT_MAX_CHARS) {
          detectionCount = Math.max(0, largest(detection.length, (n) => build(fixCount, rowCount, diagram, n)));
        }
      }
    }
  }
  const body = build(fixCount, rowCount, diagram, detectionCount);
  // Last resort (a single oversized line): keep the head, which holds the marker, heading and summary.
  return body.length > COMMENT_MAX_CHARS ? `${body.slice(0, COMMENT_MAX_CHARS - 1)}\n` : body;
}
