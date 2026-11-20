/** Types of the pure game model. Plain security terms only (themed names live in game/theme.ts). */
import type { AttackPath, ChokePoints, ChokeStep, DecoyResult, DetectionResult, EdgeDetail, EdgeKind, Evidence, EntryPoint, NodeType, PathDetection, SecurityGraph } from '@hauntedcloud/engine';

export type RoomState = 'normal' | 'sealed';
export type CorridorState = 'open' | 'maybe' | 'warded' | 'residual' | 'new';
export type Side = 'N' | 'E' | 'S' | 'W';
/** Integer column and row on the tile grid. */
export interface Cell {
  c: number;
  r: number;
}
export interface Rect {
  c: number;
  r: number;
  w: number;
  h: number;
}

/** What the model needs from the engine: engine output only, never raw plans. */
export interface MazeInput {
  graph: SecurityGraph;
  attackPaths: readonly AttackPath[];
  chokePoints: ChokePoints;
  /** Engine `EntryPoint` records (the first step of a run reads `edges[0]`). */
  entryPointInfo: readonly EntryPoint[];
  entryPoints: ReadonlySet<string>;
  crownJewels: ReadonlySet<string>;
  /** Engine `hopDistances`; unreachable nodes are absent. */
  hops: ReadonlyMap<string, number>;
  /** Engine detection result (per path: stealth, label, first logged step). Empty when the scan had none. */
  detection: DetectionResult;
  /** Engine `scan().decoys` (decoys the plan holds or an approved decoy adds). Optional: absent means none. */
  decoys?: readonly DecoyResult[];
}

export interface Room {
  id: string;
  name: string;
  type: NodeType;
  /** 0 = centre (crown jewels); larger = further out. */
  ring: number;
  hop: number | null;
  isEntryPoint: boolean;
  isCrownJewel: boolean;
  /** Node finding `iam:admin-equivalent` (read from the engine, not inferred). */
  isAdminEquivalent: boolean;
  rect: Rect;
  state: RoomState;
}

/** One-way game object per ordered node pair with at least one engine edge. */
export interface Corridor {
  id: string;
  from: string;
  to: string;
  /** Engine `edgeKey` of every collapsed edge, primary first. */
  edgeIds: string[];
  /** Details of every collapsed edge, primary first. */
  edges: EdgeDetail[];
  kinds: EdgeKind[];
  kind: EdgeKind;
  technique: string;
  weight: number;
  confidence: 'certain' | 'conditional';
  evidence: Evidence;
  logged: boolean | null;
  state: CorridorState;
  choke: ChokeStep | null;
}

/** The drawn corridor of one unordered pair. */
export interface Route {
  tunnel: false;
  /** Ordered from room `a` to room `b`, 4-connected, including the two port cells. */
  cells: Cell[];
  sideA: Side;
  sideB: Side;
  /** Cells of this route that cross another route. */
  bridges: Cell[];
}
export interface Tunnel {
  tunnel: true;
  from: Cell;
  to: Cell;
}
export interface Link {
  a: string;
  b: string;
  ab: Corridor | null;
  ba: Corridor | null;
  route: Route | Tunnel;
}

export const CELL_KINDS = ['empty', 'room-floor', 'doorway', 'corridor', 'bridge', 'wall'] as const;
export type CellKind = (typeof CELL_KINDS)[number];
export interface TileMap {
  width: number;
  height: number;
  /** Row-major indexes into CELL_KINDS. */
  kinds: Uint8Array;
  /** For wall cells: bit 1 = floor to the north, 2 = east, 4 = south, 8 = west. */
  wallMask: Uint8Array;
}

export interface Maze {
  seed: number;
  rooms: ReadonlyMap<string, Room>;
  corridors: ReadonlyMap<string, Corridor>;
  links: readonly Link[];
  tiles: TileMap;
  tunnels: number;
  entryPoints: readonly string[];
  crownJewels: readonly string[];
  hiddenRooms: number;
  hiddenBridges: number;
  par: number | null;
  topPath: AttackPath | null;
  /**
   * The listed attack path the replay follows: `topPath`, except that when the maze has a decoy and the top path does not pass its
   * holder's room, it is the best listed path that does (so the replay can reach the decoy). Chosen by `replayFor` (decoys.ts).
   */
  replay: AttackPath | null;
  /** The engine's detection result of `topPath` (stealth, label, first logged step), or null. */
  topDetection: PathDetection | null;
  riskScore: number | null;
  phase: 'before' | 'after-fix';
  noRoute: boolean;
  /** Entry point records for the first step of a run. */
  entryPointInfo: ReadonlyMap<string, EntryPoint>;
  /** Grid size in tiles (cropped to the used area plus MARGIN). */
  width: number;
  height: number;
  /** Highest ring index with a room. */
  maxRing: number;
  /** Decoys of the scan this maze shows (props in the holder's room). Empty when the plan has none. */
  decoys: readonly Decoy[];
}

export type DecoyState = 'waiting' | 'lit' | 'blind';
/** A decoy of the engine scan, placed in the room of its holder. Numbers are the engine's. */
export interface Decoy {
  /** The decoy node id. */
  id: string;
  name: string;
  kind: string;
  /** The room (holder) that shows the prop. */
  room: string;
  /** Engine `detectedAtStep`: the step at which a touch is recorded, or null (no log can see it). */
  detectedAtStep: number | null;
  /** Engine `firstAlertedStep`, or null. */
  firstAlertedStep: number | null;
}

/** What one step shows: copied from the engine, never recomputed. */
export interface StepFacts {
  kinds: EdgeKind[];
  kind: EdgeKind;
  technique: string;
  weight: number;
  confidence: 'certain' | 'conditional';
  logged: boolean | null;
  evidence: Evidence;
}
export interface Move {
  /** `internet` for the first step. */
  from: string;
  to: string;
  corridorId: string | null;
  step: StepFacts;
}

export type RunStatus = 'choosing' | 'playing' | 'won' | 'stuck';
export interface Run {
  entry: string | null;
  path: readonly string[];
  moves: readonly Move[];
  status: RunStatus;
  /** Blast radius view: the room it is shown from, or null. */
  blast: string | null;
  replay: { index: number } | null;
  /** Last refusal reason or message (announced in the live region). */
  notice: string | null;
}
export type RunAction =
  | { type: 'choose-entry'; room: string }
  | { type: 'move'; room: string }
  | { type: 'undo' }
  | { type: 'note'; text: string }
  | { type: 'restart' }
  | { type: 'toggle-blast'; room: string | null }
  | { type: 'replay-start' }
  | { type: 'replay-next' }
  | { type: 'replay-stop' };
