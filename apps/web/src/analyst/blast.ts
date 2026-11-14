/**
 * The engine result behind the Blast radius panel and the graph highlight.
 * No analysis lives here: it picks the engine function (leak simulation for an identity, a secret or a
 * credential holder, blast radius for everything else) and calls it. The UI never traverses the graph.
 */
import { blastRadius, isLeakSubject, leakSimulation, type BlastRadius, type LeakSimulation } from '@hauntedcloud/engine';
import type { ScanSession } from './load';
import type { Selection } from './state';

export type BlastResult = BlastRadius | LeakSimulation;

/** True for a leak simulation (the "what if this key leaks?" result). */
export const isLeak = (result: BlastResult): result is LeakSimulation => 'subject' in result;

/** The engine result for the selected node, or null when no node is selected. */
export function blastFor(session: ScanSession, selection: Selection | null): BlastResult | null {
  if (selection?.kind !== 'node') return null;
  const { graph, attackPaths, crownJewelPins } = session.result;
  if (!graph.nodes.some((n) => n.id === selection.id)) return null;
  return isLeakSubject(graph, selection.id)
    ? leakSimulation(graph, selection.id, attackPaths, { pins: crownJewelPins })
    : blastRadius(graph, selection.id, { pins: crownJewelPins });
}
