/**
 * Yen's k-shortest simple paths on the collapsed graph (.kiro/specs/attack-paths/design.md).
 *
 * Weights are the search weights of the collapsed steps (effective weight of the primary edge, so
 * conditional edges rank harder). Dijkstra breaks ties by node id and relaxes successors in sorted
 * order, so the result never depends on input order.
 *
 * Guarantee: the returned weights are the k smallest simple-path weights. When several paths tie at
 * the cutoff weight, which of them is returned is deterministic but not necessarily the
 * lexicographically smallest. The result is sorted by (weight, nodes joined with ">").
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import type { CollapsedGraph } from './collapse';

export interface RawPath {
  /** From the source to the target, no repeated node. */
  nodes: string[];
  /** Sum of the search weights of the steps, added in path order. */
  weight: number;
}

const keyOf = (nodes: readonly string[]): string => nodes.join('>');
const edgeKey = (from: string, to: string): string => `${from}>${to}`;

function compareRaw(a: RawPath, b: RawPath): number {
  return a.weight - b.weight || compareStrings(keyOf(a.nodes), keyOf(b.nodes));
}

/** Weight of a node sequence: the search weights added in path order (same sum for the same path). */
function weightOf(g: CollapsedGraph, nodes: readonly string[]): number {
  let total = 0;
  for (let i = 0; i + 1 < nodes.length; i++) total += (g.step(nodes[i] as string, nodes[i + 1] as string) as { searchWeight: number }).searchWeight;
  return total;
}

// ---------------------------------------------------------------------------
// Binary heap ordered by (distance, node id)
// ---------------------------------------------------------------------------

interface HeapItem {
  dist: number;
  node: string;
}

const lessThan = (a: HeapItem, b: HeapItem): boolean => a.dist < b.dist || (a.dist === b.dist && compareStrings(a.node, b.node) < 0);

class MinHeap {
  private readonly items: HeapItem[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: HeapItem): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!lessThan(items[i] as HeapItem, items[parent] as HeapItem)) break;
      [items[i], items[parent]] = [items[parent] as HeapItem, items[i] as HeapItem];
      i = parent;
    }
  }
  pop(): HeapItem | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined) return top;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && lessThan(items[left] as HeapItem, items[smallest] as HeapItem)) smallest = left;
        if (right < items.length && lessThan(items[right] as HeapItem, items[smallest] as HeapItem)) smallest = right;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest] as HeapItem, items[i] as HeapItem];
        i = smallest;
      }
    }
    return top;
  }
}

// ---------------------------------------------------------------------------
// Dijkstra with removed nodes and edges
// ---------------------------------------------------------------------------

function shortestPath(
  g: CollapsedGraph,
  source: string,
  target: string,
  removedNodes: ReadonlySet<string>,
  removedEdges: ReadonlySet<string>,
): string[] | undefined {
  if (removedNodes.has(source) || removedNodes.has(target)) return undefined;
  const dist = new Map<string, number>([[source, 0]]);
  const previous = new Map<string, string>();
  const done = new Set<string>();
  const heap = new MinHeap();
  heap.push({ dist: 0, node: source });
  for (let item = heap.pop(); item !== undefined; item = heap.pop()) {
    if (done.has(item.node)) continue;
    done.add(item.node);
    if (item.node === target) break;
    for (const step of g.out.get(item.node) ?? []) {
      const to = step.to;
      if (done.has(to) || removedNodes.has(to) || removedEdges.has(edgeKey(item.node, to))) continue;
      const candidate = item.dist + step.searchWeight;
      const known = dist.get(to);
      if (known === undefined || candidate < known) {
        dist.set(to, candidate);
        previous.set(to, item.node);
        heap.push({ dist: candidate, node: to });
      }
    }
  }
  if (!done.has(target)) return undefined;
  const nodes = [target];
  for (let at = target; at !== source; ) {
    at = previous.get(at) as string;
    nodes.push(at);
  }
  return nodes.reverse();
}

// ---------------------------------------------------------------------------
// Yen
// ---------------------------------------------------------------------------

/**
 * Up to `k` simple paths from `source` to `target`, cheapest first. Returns `[]` when `k` < 1, when
 * `source` equals `target`, or when the target is unreachable.
 */
export function kShortestSimplePaths(g: CollapsedGraph, source: string, target: string, k: number): RawPath[] {
  if (!Number.isInteger(k) || k < 1 || source === target) return [];
  const firstNodes = shortestPath(g, source, target, new Set(), new Set());
  if (firstNodes === undefined) return [];

  const accepted: RawPath[] = [{ nodes: firstNodes, weight: weightOf(g, firstNodes) }];
  const seen = new Set<string>([keyOf(firstNodes)]);
  const candidates: RawPath[] = [];

  while (accepted.length < k) {
    const last = accepted[accepted.length - 1] as RawPath;
    for (let i = 0; i + 1 < last.nodes.length; i++) {
      const spur = last.nodes[i] as string;
      const root = last.nodes.slice(0, i + 1);
      const removedEdges = new Set<string>();
      for (const path of accepted) {
        if (path.nodes.length > i + 1 && root.every((node, index) => path.nodes[index] === node)) {
          removedEdges.add(edgeKey(path.nodes[i] as string, path.nodes[i + 1] as string));
        }
      }
      const removedNodes = new Set(root.slice(0, -1));
      const spurNodes = shortestPath(g, spur, target, removedNodes, removedEdges);
      if (spurNodes === undefined) continue;
      const nodes = [...root.slice(0, -1), ...spurNodes];
      const key = keyOf(nodes);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ nodes, weight: weightOf(g, nodes) });
    }
    if (candidates.length === 0) break;
    candidates.sort(compareRaw);
    accepted.push(candidates.shift() as RawPath);
  }
  return accepted.sort(compareRaw);
}
