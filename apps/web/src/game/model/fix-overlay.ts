/**
 * After an approved fix: the maze is rebuilt from the engine's re-scan but keeps every room rectangle and every
 * existing route of the maze the player knew. Which corridor is sealed, residual, new or which room is sealed
 * is read from engine results (the validation's edge lists, the plan's residual steps, the after scan's
 * attack paths and hop distances); the model never searches the graph itself.
 */
import { compareStrings, hopDistances, rescanFixed, stepKey, type AnalyzedScanResult, type FixPlan, type RemediationContext, type Validation } from '@hauntedcloud/engine';
import { corridorsFor, pairsOf } from './corridors';
import { replayFor } from './decoys';
import { inputFromResult } from './engine-input';
import { centreOf } from './grid';
import { occupancyOfLinks, routeLink } from './router';
import { tileMapFor } from './tilemap';
import type { Corridor, Link, Maze, MazeInput, Rect, Room } from './types';

export interface FixResultInput {
  after: AnalyzedScanResult;
  afterInput: MazeInput;
  /** `Validation.edges.removed` (engine edge keys). */
  removedEdgeIds: readonly string[];
  /** `Validation.edges.added`. */
  addedEdgeIds: readonly string[];
  /** `FixPlan.residual[].key` (`from>to>kind`). */
  residualStepKeys: readonly string[];
  /** Before and after numbers from the validation, untouched. */
  numbers: { jewelsBefore: number; jewelsAfter: number; pathsBefore: number; pathsAfter: number; topRiskBefore: number; topRiskAfter: number };
}

export type FixResultOutcome = { ok: true; fix: FixResultInput } | { ok: false; reason: string };

/** The engine's re-scan of an approved plan plus the lists the overlay needs. */
export function fixResultFor(ctx: RemediationContext, plan: FixPlan, validation: Validation): FixResultOutcome {
  const out = rescanFixed(ctx, plan);
  if (!out.ok) return { ok: false, reason: out.reason };
  return {
    ok: true,
    fix: {
      after: out.result,
      afterInput: inputFromResult(out.result),
      removedEdgeIds: validation.edges.removed,
      addedEdgeIds: validation.edges.added,
      residualStepKeys: plan.residual.map((r) => r.key),
      numbers: {
        jewelsBefore: validation.reachability.jewelsBefore.length,
        jewelsAfter: validation.reachability.jewelsAfter.length,
        pathsBefore: validation.listedPaths.before.length,
        pathsAfter: validation.listedPaths.after.length,
        topRiskBefore: validation.topRisk.before,
        topRiskAfter: validation.topRisk.after,
      },
    },
  };
}

export function applyFix(before: Maze, fix: FixResultInput): Maze {
  const input = fix.afterInput;
  const ids = [...before.rooms.keys()];
  const idSet = new Set(ids);
  const afterCorridors = new Map<string, Corridor>(corridorsFor(input, idSet).map((c) => [c.id, c]));
  const removed = new Set(fix.removedEdgeIds);
  const added = new Set(fix.addedEdgeIds);
  const residualKeys = new Set(fix.residualStepKeys);
  for (const path of input.attackPaths) for (const s of path.steps) residualKeys.add(stepKey(s));

  const corridors = new Map<string, Corridor>();
  for (const old of before.corridors.values()) {
    const now = afterCorridors.get(old.id);
    const stillThere = now !== undefined && now.edgeIds.some((id) => old.edgeIds.includes(id));
    if (stillThere) {
      const residual = residualKeys.has(stepKey({ from: now.from, to: now.to, kind: now.kind }));
      corridors.set(old.id, { ...now, state: residual ? 'residual' : now.confidence === 'conditional' ? 'maybe' : 'open' });
    } else if (now !== undefined && now.edgeIds.every((id) => added.has(id))) {
      corridors.set(old.id, { ...now, state: 'new' });
    } else if (old.edgeIds.every((id) => removed.has(id))) {
      corridors.set(old.id, { ...old, state: 'warded' });
    } else {
      // The corridor is gone from the scan but the validation does not list all its edges as removed: keep it as it was.
      corridors.set(old.id, old);
    }
  }
  for (const [id, now] of afterCorridors) if (!corridors.has(id)) corridors.set(id, { ...now, state: 'new' });

  // Rooms: same rectangles; state and hop from the after scan.
  const rooms = new Map<string, Room>();
  for (const room of before.rooms.values()) {
    const hop = input.hops.get(room.id) ?? null;
    rooms.set(room.id, {
      ...room,
      hop,
      isEntryPoint: input.entryPoints.has(room.id),
      isCrownJewel: input.crownJewels.has(room.id),
      state: hop === null ? 'sealed' : 'normal',
    });
  }

  // Links: keep every route; route a pair only when it had no link before.
  const rects: Rect[] = ids.map((id) => (rooms.get(id) as Room).rect);
  const sorted = [...corridors.values()].sort((a, b) => compareStrings(a.id, b.id));
  const pairs = pairsOf(sorted);
  const known = new Map<string, Link>(before.links.map((l) => [`${l.a}\n${l.b}`, l]));
  const kept = before.links.filter((l) => pairs.some((p) => p.a === l.a && p.b === l.b));
  const occ = occupancyOfLinks(before.width, before.height, rects, kept);
  let linkNo = kept.filter((l) => !l.route.tunnel).length;
  const index = new Map(ids.map((id, i) => [id, i]));
  let tunnels = kept.filter((l) => l.route.tunnel).length;
  const links: Link[] = pairs.map((p) => {
    const old = known.get(`${p.a}\n${p.b}`);
    if (old !== undefined) return { ...old, ab: p.ab, ba: p.ba };
    linkNo += 1;
    const route = routeLink(occ, index.get(p.a) as number, index.get(p.b) as number, linkNo);
    if (route === null) {
      tunnels += 1;
      return { a: p.a, b: p.b, ab: p.ab, ba: p.ba, route: { tunnel: true, from: centreOf((rooms.get(p.a) as Room).rect), to: centreOf((rooms.get(p.b) as Room).rect) } };
    }
    return { a: p.a, b: p.b, ab: p.ab, ba: p.ba, route };
  });

  const top = input.attackPaths[0] ?? null;
  return {
    ...before,
    rooms,
    corridors,
    links,
    tiles: tileMapFor(before.width, before.height, rects, links),
    tunnels,
    entryPoints: ids.filter((id) => input.entryPoints.has(id)),
    crownJewels: ids.filter((id) => input.crownJewels.has(id)),
    hiddenBridges: input.chokePoints.edges.filter((c) => !idSet.has(c.from) || !idSet.has(c.to)).length,
    par: top === null ? null : top.totalWeight,
    topPath: top,
    replay: replayFor(top, input.attackPaths, before.decoys),
    topDetection: top === null ? null : (input.detection.paths.find((p) => p.id === top.id) ?? null),
    riskScore: top === null ? null : top.risk.score,
    phase: 'after-fix',
    noRoute: top === null,
    entryPointInfo: new Map(input.entryPointInfo.map((e) => [e.node, e])),
  };
}

/** Hop distances of the after graph (the engine's function), for callers that need them directly. */
export const afterHops = (after: AnalyzedScanResult): ReadonlyMap<string, number> => hopDistances(after.graph);
