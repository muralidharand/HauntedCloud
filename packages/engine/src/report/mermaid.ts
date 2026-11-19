/**
 * Mermaid diagram of the new attack paths. Every label goes through `mermaidLabel`: any character outside a
 * small safe set becomes a Mermaid entity (`#NN;`), so a resource name cannot end a quoted label or inject
 * syntax. No Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';
import { INTERNET_ID } from '../graph/ids';
import { MERMAID_MAX_NODES, MERMAID_MAX_PATHS } from './comment';
import { nodeLabel } from './labels';

export const MERMAID_LABEL_MAX = 48;
const SAFE = /^[A-Za-z0-9 ._:/@-]$/;

/** Cut to `MERMAID_LABEL_MAX` characters (code points), then entity-escape everything outside the safe set. */
export function mermaidLabel(text: string): string {
  const chars = Array.from(text);
  const cut = chars.length > MERMAID_LABEL_MAX ? `${chars.slice(0, MERMAID_LABEL_MAX - 3).join('')}...` : text;
  let out = '';
  for (const ch of cut) out += SAFE.test(ch) ? ch : `#${ch.codePointAt(0)};`;
  return out;
}

export interface MermaidResult {
  /** Diagram source (no code fence). */
  source: string;
  /** Empty when nothing was cut; otherwise a sentence for under the diagram. */
  note: string;
}

export function renderMermaid(paths: readonly { path: Pick<AttackPath, 'nodes' | 'edgeKinds'> }[]): MermaidResult {
  const ids = new Map<string, string>();
  const nodeOrder: string[] = [];
  const edges = new Set<string>();
  const edgeLines: string[] = [];
  const jewels = new Set<string>();
  let used = 0;
  for (const { path } of paths.slice(0, MERMAID_MAX_PATHS)) {
    const fresh = new Set(path.nodes.filter((n) => !ids.has(n)));
    if (ids.size + fresh.size > MERMAID_MAX_NODES) break;
    used++;
    for (const n of path.nodes) {
      if (!ids.has(n)) {
        ids.set(n, `n${ids.size}`);
        nodeOrder.push(n);
      }
    }
    jewels.add(path.nodes[path.nodes.length - 1] as string);
    path.edgeKinds.forEach((kind, i) => {
      const from = ids.get(path.nodes[i] as string) as string;
      const to = ids.get(path.nodes[i + 1] as string) as string;
      const key = `${from}|${kind}|${to}`;
      if (edges.has(key)) return;
      edges.add(key);
      edgeLines.push(`  ${from} -->|"${mermaidLabel(kind)}"| ${to}`);
    });
  }
  const lines = ['flowchart LR'];
  for (const n of nodeOrder) lines.push(`  ${ids.get(n)}["${mermaidLabel(nodeLabel(n))}"]`);
  lines.push(...edgeLines);
  lines.push('  classDef door fill:#fde2e2,stroke:#c0392b');
  lines.push('  classDef jewel fill:#fff3cd,stroke:#b7791f');
  const doors = nodeOrder.filter((n) => n === INTERNET_ID).map((n) => ids.get(n) as string);
  const jewelIds = nodeOrder.filter((n) => jewels.has(n)).map((n) => ids.get(n) as string);
  if (doors.length > 0) lines.push(`  class ${doors.join(',')} door`);
  if (jewelIds.length > 0) lines.push(`  class ${jewelIds.join(',')} jewel`);
  const cut = used < paths.length;
  if (cut) lines.push(`  %% cut: showing ${used} of ${paths.length} paths`);
  const note = cut ? `Diagram shows ${used} of ${paths.length} new paths (at most ${MERMAID_MAX_PATHS} paths and ${MERMAID_MAX_NODES} nodes).` : '';
  return { source: lines.join('\n'), note };
}
