/** The one file that reads a ScanSession-like object: it copies engine output into a MazeInput. */
import { hopDistances, listCrownJewels, listEntryPoints, type AnalyzedScanResult } from '@hauntedcloud/engine';
import type { MazeInput } from './types';

export interface SessionLike {
  result: AnalyzedScanResult;
  entryPoints: ReadonlySet<string>;
  crownJewels: ReadonlySet<string>;
  hops: ReadonlyMap<string, number>;
}

export function inputFromSession(session: SessionLike): MazeInput {
  const r = session.result;
  return {
    graph: r.graph,
    attackPaths: r.attackPaths,
    chokePoints: r.chokePoints,
    entryPointInfo: r.entryPoints,
    entryPoints: session.entryPoints,
    crownJewels: session.crownJewels,
    hops: session.hops,
    detection: r.detection,
    decoys: r.decoys,
  };
}

/** The maze input of any engine result (used for the re-scan after an approved fix). Calls the engine's own functions. */
export function inputFromResult(result: AnalyzedScanResult): MazeInput {
  return {
    graph: result.graph,
    attackPaths: result.attackPaths,
    chokePoints: result.chokePoints,
    entryPointInfo: result.entryPoints,
    entryPoints: new Set(listEntryPoints(result.graph)),
    crownJewels: new Set(listCrownJewels(result.graph, result.crownJewelPins)),
    hops: hopDistances(result.graph),
    detection: result.detection,
    decoys: result.decoys,
  };
}