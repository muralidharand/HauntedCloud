# Design Document

## Overview

`maze-game` adds a playable maze to `apps/web`. It has three layers, and only the first holds rules:

1. **Model** (`apps/web/src/game/model/`): pure TypeScript. Builds a `Maze` from engine output, and runs a `Run` (the attacker's play) through pure functions. No Phaser, React, DOM, `Math.random` or `Date.now`.
2. **Renderer** (`apps/web/src/game/render/`): Phaser 3. Draws a `Maze` + `Run` snapshot and turns pointer and keyboard input into Model actions. Loaded by dynamic import, `ssr: false`.
3. **Shell** (`apps/web/src/game/ui/` and `analyst/state.ts`): React panels (HUD, move log, room list, aria-live region), the "Lights on" toggle, and the wiring to the shared analyst state.

The game never computes a security result. Everything it shows (entry points, crown jewels, hop distances, steps, techniques, evidence, blast radius, choke points, fix numbers) is read from engine output or produced by an engine function. The few "decisions" the Model makes are game rules over that output (what is passable, what is revealed, what the score is), and each is a pure function with tests.

Steering already updated for this spec (steering first): the "Maze game values", corridor and room states, keys rule and link rule in `.kiro/steering/game-design.md`. The constants live only in `apps/web/src/game/model/constants.ts`; a test compares them with that table.

### Engine additions (all small, no new analysis)

| Addition | Where | Why |
| --- | --- | --- |
| Export `collapseEdges`, `edgeDetail` (and the `CollapsedStep` type) from the index | `packages/engine/src/index.ts` | The Model builds Corridors with the engine's collapse rule (primary edge = lowest effective weight then kind; confidence = certain if any edge is certain). It must not copy that rule. |
| Export `IAM_ADMIN_EQUIVALENT` | `index.ts` (constant already in `graph/findings.ts`) | The cursed key reads the node finding by constant, not a string literal. |
| `rescanFixed(ctx, plan)` | `packages/engine/src/remediation/rescan.ts`, exported through `remediation/index.ts` | Returns the `AnalyzedScanResult` of the patched model, so the maze can rebuild after approval. |

```ts
export type RescanOutcome =
  | { ok: true; result: AnalyzedScanResult; planDigest: string }
  | { ok: false; reason: string };
/** Same steps as validateOps (applyOps, mapAndLink, scan). Never throws. */
export function rescanFixed(ctx: RemediationContext, plan: FixPlan): RescanOutcome;
```

`validate.ts` already does `applyOps -> mapAndLink -> scan` inside `validateOps`. Task 1 extracts that into one shared internal function used by both `validateOps` and `rescanFixed`, so a test can assert the Validation's `jewelsAfter`, `edges` and `listedPaths.after` equal what the rescan returns (one code path, checked from both sides). A plan with unresolved parameters or conflicts returns `{ ok: false }`, like the validation's flags.

## Architecture

```mermaid
flowchart LR
  subgraph engine[@hauntedcloud/engine]
    S[ScanResult + analysis]
    H[hopDistances / listEntryPoints / listCrownJewels]
    B[blastRadius]
    C[collapseEdges]
    R[remediation: validateFixes, rescanFixed]
  end
  subgraph model[game/model - pure]
    I[engine-input.ts: MazeInput]
    L[layout.ts: Maze]
    P[run.ts: Run, step]
    X[fix-overlay.ts]
    F[fog.ts / keys.ts / score.ts / replay.ts]
  end
  subgraph shell[React shell]
    St[analyst/state.ts reducer: session, selection, tab, fix, view, run]
    HUD[HUD, log, room list, live region]
  end
  subgraph render[Phaser, client only]
    Sc[MazeScene]
  end
  S --> I
  H --> I
  C --> L
  B --> F
  R --> X
  I --> L --> P
  X --> L
  St <--> P
  St --> HUD
  St --> Sc
  Sc -->|actions: chooseDoor, move, select| St
```

Data flow is one way: engine output -> Model (`buildMaze`) -> immutable `Maze` -> `Run` transitions (pure `step(maze, run, action)`) -> snapshot -> Renderer and DOM panels. Input goes back as actions through the reducer. The Renderer keeps no rules; it keeps only sprites and tweens.

## Model

### Files

```
game/
  theme.ts                 Halloween names, icon ids, labels: the only mapping to themed words
  CREDITS.md
  model/
    constants.ts           MAX_ROOMS, rating constants, grid values (TILE_SIZE, ROOM_W, ROOM_H, RING_GAP, MARGIN, routing costs): single definition
    types.ts               Maze, Room, Corridor, Link, Route, TileMap, Run, RunAction, MoveResult, Key
    hash.ts                fnv1a32(string), seed from ids
    visible-set.ts         chooseVisibleSet(input) -> { nodes, hidden }
    grid.ts                ring squares, room rectangles, ports (pure integer geometry)
    router.ts              routeLink(occupancy, from, to) -> Route | null (Dijkstra on cell x direction)
    tilemap.ts             tileMapFor(maze) -> TileMap (cell kinds, wall cells, wall masks)
    layout.ts              buildMaze(input) -> Maze: rooms on rings, links routed, tile map
    corridors.ts           corridorsFor(graph, nodes), linksOf(corridors)
    fix-overlay.ts         applyFix(maze, overlay) -> Maze   (states, new corridors, sealed rooms)
    run.ts                 newRun, step (chooseDoor, move, undo, restart, toggleFog, startReplay, replayNext, stopReplay)
    fog.ts                 revealed(maze, run)
    keys.ts                keysFor(maze, run)  (derived from the move log)
    score.ts               playerWeight, par, rating
    directions.ts          exitsOf(maze, run), pickExit(maze, run, direction)
    replay.ts              trailOf(maze) from attackPaths[0]
    red-fog.ts             fogFor(session, maze, run, room) calls the engine blastRadius
    engine-input.ts        MazeInput from ScanSession (+ optional FixResultInput); the only file that calls engine functions
  render/                  Phaser (client only): boot.ts, MazeScene.ts, tilemap.ts (cell kind -> tile index), draw-room.ts, draw-route.ts, textures.ts, input.ts
  ui/                      StartScreen.tsx, MazeView.tsx (dynamic import), preload.ts, Hud.tsx, MoveLog.tsx, RoomList.tsx, KeyLegend.tsx, LiveRegion.tsx, FallbackNotice.tsx
  test-hook.ts             window.__hcMaze, only when NEXT_PUBLIC_E2E === '1'
public/game/
  tiles/tiny-dungeon.png   CC0 tilesheet (Kenney "Tiny Dungeon"), listed in CREDITS.md
```

The existing wording test (analyst code has no themed words) is extended: it reads the word list from `theme.ts` and fails if any of those words appears in `game/model/`, `game/ui/` identifiers, `analyst/`, or the engine.

### Types

```ts
type RoomState = 'normal' | 'sealed';
type CorridorState = 'open' | 'maybe' | 'warded' | 'residual' | 'new';
type Cell = { c: number; r: number };            // integer column and row on the tile grid

interface Room {
  id: string;                 // engine node id
  name: string; type: NodeType;
  ring: number;               // 0 = sanctum (centre), increasing outward
  hop: number | null;         // engine hopDistances value, null if unreachable
  isDoor: boolean; isPumpkin: boolean;     // from listEntryPoints / listCrownJewels sets
  isAdminEquivalent: boolean; // node.findings includes IAM_ADMIN_EQUIVALENT (read, not inferred)
  rect: { c: number; r: number; w: number; h: number };   // top-left cell and size in tiles (ROOM_W x ROOM_H)
  state: RoomState;
}

interface Corridor {          // one-way game rule object, one per ordered pair that has an engine edge
  id: string;                 // `${from}>${to}`
  from: string; to: string;
  edgeIds: string[];          // engine edgeKey of every collapsed edge, primary first
  kinds: EdgeKind[];          // primary first
  kind: EdgeKind; technique: string; weight: number;
  confidence: 'certain' | 'conditional';
  evidence: Evidence; logged: boolean | null;
  state: CorridorState;
  choke: ChokeStep | null;    // engine object, by `stepKey` lookup
}

/** The drawn corridor of one unordered pair. */
interface Route {
  cells: Cell[];              // ordered from room `a` to room `b`, 4-connected, includes the two port cells
  portA: Cell; portB: Cell;   // the free cells just outside the rooms
  bridges: Cell[];            // cells of this route that cross another route (subset of cells)
  tunnel: false;
}
interface Tunnel { tunnel: true; from: Cell; to: Cell }   // straight fallback between the two room centres

interface Link { a: string; b: string; ab: Corridor | null; ba: Corridor | null; route: Route | Tunnel }   // a < b by code unit

type CellKind = 'empty' | 'room-floor' | 'doorway' | 'corridor' | 'bridge' | 'wall';
interface TileMap {
  width: number; height: number;                 // in tiles
  kinds: Uint8Array;                             // row-major CellKind codes (deterministic)
  wallMask: Uint8Array;                          // for wall cells: 4-bit mask of neighbouring floor cells N,E,S,W
}

interface Maze {
  seed: number;
  rooms: ReadonlyMap<string, Room>;  // insertion order = sorted by id
  corridors: ReadonlyMap<string, Corridor>;
  links: readonly Link[];
  tiles: TileMap;
  tunnels: number;                   // count of links that fell back to a tunnel
  doors: readonly string[]; pumpkins: readonly string[];
  hiddenRooms: number; hiddenBridges: number;
  par: number | null;                // attackPaths[0].totalWeight
  topPath: AttackPath | null;        // the engine path, unchanged
  riskScore: number | null;          // attackPaths[0].risk.score, display only
  phase: 'before' | 'after-fix';
  noRoute: boolean;                  // no listed attack path
}
```

`Maze` is immutable data (readonly maps); every function returns new values and never mutates its input. The `tiles` arrays are built once and never written afterwards.

### Engine input (`engine-input.ts`)

The one file that calls engine functions.

```ts
interface MazeInput {
  graph: SecurityGraph;
  attackPaths: readonly AttackPath[];
  chokePoints: ChokePoints;
  doors: ReadonlySet<string>;          // session.entryPoints
  pumpkins: ReadonlySet<string>;       // session.crownJewels
  hops: ReadonlyMap<string, number>;   // session.hops
}
export const inputFromSession = (s: ScanSession): MazeInput;
```

Everything else in `model/` takes a `MazeInput` (or a `Maze`), so property tests can build inputs from generated graphs by calling the engine's public functions on a plain `SecurityGraph`, with no Scan Session or parser.

### Visible set (`visible-set.ts`)

Implements the steering rule.

1. `nodes` = ordered, de-duplicated node ids of `attackPaths` in listed order, minus `internet`. Path P1 is added whole. For each later path, add its not-yet-present nodes if the total stays <= `MAX_ROOMS`; otherwise skip that path (a later, shorter path may still fit).
2. Candidates for the remaining space = nodes at 1 hop from the chosen set in either direction over `graph.edges` (excluding `internet` and self), sorted by (`hops` value ascending, absent last) then id. Add until `MAX_ROOMS`.
3. If there are no listed paths, rule 1 gives the empty set; step 2 then starts from the doors (entry points), so a cloud with no route still shows its doors and their neighbours.
4. `hidden` = graph nodes (not `internet`) not in the set. `hiddenBridges` = count of `chokePoints.edges` with an endpoint outside the set.

Edge cases: the top path longer than `MAX_ROOMS` (all of it is kept, so the maze may exceed the cap; documented in the HUD as "N rooms shown"). Property: every node of `attackPaths[0]` is in the set.

### Layout (`grid.ts`, `router.ts`, `tilemap.ts`, `layout.ts`)

`buildMaze(input) -> Maze`. All arithmetic is integer; there is no trigonometry, so the tile map is the same on every JavaScript engine. All values come from the "Maze game values" table (`constants.ts`).

**1. Visible set and seed.** As above. Sort ids by code unit; `seed = fnv1a32(ids.join('\n'))`.

**2. Rings.** Pumpkins form ring 0 (the sanctum), even if their hop distance is small (a pumpkin that is also a door stays a door for choosing). Other rooms are grouped by hop value; groups ordered by hop ascending and numbered from the outside inward, so hop 1 (the doors) is the outermost normal ring. Rooms with no distance form one extra ring outside that ("unreachable"). Ring numbers run from 0 (centre) to `R`.

**3. Ring squares.** Ring k is the outline of a square centred on the grid centre, at Chebyshev distance `h_k` from it: `h_0 = 4` and `h_k = h_(k-1) + ROOM_H + RING_GAP`. Its perimeter is the clockwise list of cells (starting at the top-left corner) of that outline, `P_k = 8 * h_k` cells. A single-room ring places the room at the top-middle (ring 0: the centre cell).

**4. Order and slots.** Process rings from the outermost inward. Key of a room = the median of the perimeter positions (scaled to per-mille of `P`) of its already placed neighbours in the next-outer ring, or `fnv1a32(seed + id) mod 1000` when it has none (the outermost ring always uses the hash). Sort by (key, `fnv1a32(seed + id)`, id). The i-th of n rooms gets the perimeter position `(start_k + floor(i * P_k / n)) mod P_k`, where `start_k = fnv1a32(seed + 'ring' + k) mod P_k`. The room rectangle (`ROOM_W` x `ROOM_H`) is centred on that cell and snapped inside the square (corners are shifted along the side).

**5. Fit check.** If any two rooms are closer than 2 free tiles (rectangle gap) in a ring, `h_k` for that ring and all inner-to-outer rings after it grows by 1 and the ring is placed again (a bounded loop; it ends because the perimeter grows by 8 per step). Rings never overlap: `h_k - h_(k-1) >= ROOM_H + RING_GAP` is kept. The grid is `2 * (h_max + MARGIN) + 1` tiles wide and high; the centre cell is `(h_max + MARGIN, h_max + MARGIN)`.

**6. Corridors and links** (`corridors.ts`): `collapseEdges(graph)` (engine). For every collapsed step whose two ends are rooms, one `Corridor` with the step's primary fields and `edgeIds = step.edges.map(edgeKey)`; `state = confidence === 'conditional' ? 'maybe' : 'open'`. The `internet` edges are not corridors: they are the first step of a Run, taken from the engine's `EntryPoint.edges[0]` of that door. `choke` comes from a map built once from `chokePoints.edges` keyed by `stepKey`. `linksOf` groups corridors by the unordered pair (`a < b`).

**7. Routing** (`router.ts`). One route per link, in the order (Manhattan distance of the two room centres ascending, then `a`, then `b`).

- *Occupancy:* a grid of cell owners: `free`, `room`, or `route(linkId, direction axis)`; rooms and their ports are marked first.
- *Ports:* each room has 3 ports on each horizontal side and 2 on each vertical side (offsets in the steering table). A port is the free cell just outside the room. A port serves at most one link; ports are marked used when a route is accepted.
- *Search:* Dijkstra over states `(cell, direction)`. Sources: every unused port of room `a`, with the outward direction. Goals: reaching any unused port of room `b` moving inward. Moves: straight (cost 1), turn 90 degrees (cost 1 + 2), U-turns not allowed. A step into a free cell is allowed if no cell 4-adjacent to it belongs to another route, except cells next to a port of `a` or `b`. A step into a cell owned by one earlier route is allowed only as a *bridge*: moving straight, the earlier route runs perpendicular there, the cell is not a turn of either route, not a port, and not next to a port; cost 1 + 6. A cell already used as a bridge cannot be crossed again.
- *Determinism:* the priority queue orders by (cost, insertion counter, direction order N, E, S, W, then port order N, E, S, W with lower offset first); no hash-map iteration order is used.
- *Result:* the route cells in order from `a` to `b`. If no path exists (no free port, blocked, or cost cap `4 * grid width * grid height` exceeded), `routeLink` returns `null`, and the link falls back to a `Tunnel` (a straight connection between the two room centres) and `maze.tunnels` is incremented.
- Cost: 40 rooms, at most about 100 links, a grid of about 100 x 100 cells x 4 directions: a few hundred thousand queue operations per layout, within the 300 ms budget (median of 5 runs; was 150 ms, best of 3, changed because single runs were flaky on a loaded machine). The performance test measures it.

**8. Tile map** (`tilemap.ts`): from rooms and routes. Every cell of a room rectangle is `room-floor`; the port cell of a used port (the first and last cell of a route) is a `doorway`; the other route cells are `corridor`, or `bridge` where a route crosses another. A cell of kind `empty` that is 8-adjacent to a `room-floor`, `doorway`, `corridor` or `bridge` cell becomes `wall`, and `wallMask` stores which of its N, E, S, W neighbours are floor-like (so the renderer picks a wall tile without logic). Unused ports stay walls, so each room is closed except at its doorways. Tunnels draw no cells.

`par`, `topPath`, `noRoute` and the counts are copied from engine output.

### Run and moves (`run.ts`)

```ts
interface Move {
  from: string;                 // 'internet' for the first step
  to: string;
  corridorId: string | null;    // null for the first step (internet -> door)
  step: StepFacts;              // from the engine: kind(s), technique, confidence, logged, evidence, weight
}
interface Run {
  door: string | null;          // chosen entry point
  path: readonly string[];      // room ids, door first
  moves: readonly Move[];       // the log; undo pops it
  visited: ReadonlySet<string>; // derived from path
  status: 'choosing' | 'playing' | 'won' | 'stuck';
  fog: { on: boolean; room: string | null };
  replay: { index: number } | null;
  notice: string | null;        // last refusal reason or message, announced
}
type RunAction =
  | { type: 'choose-door'; room: string }
  | { type: 'move'; room: string }
  | { type: 'undo' } | { type: 'restart' }
  | { type: 'toggle-fog'; room: string | null }
  | { type: 'replay-start' } | { type: 'replay-next' } | { type: 'replay-stop' };
export function step(maze: Maze, run: Run, action: RunAction): Run;   // pure; a refusal returns the run with only `notice` changed
```

Rules (the whole of "game logic", each a short pure function):

- `choose-door`: only when `status = 'choosing'` and `room` is in `maze.doors` and is not `sealed`. The first move is `internet -> room`, with step facts taken from the engine `EntryPoint.edges[0]` of that node (the primary edge of the internet pair). `status` becomes `playing`, or `won` if the door is also a pumpkin.
- `move`: `playing` only. Needs a corridor `current -> room` in the maze with state in {`open`, `maybe`, `residual`, `new`}; refuses `warded` ("sealed by fix"), a missing corridor ("not connected"), a visited room ("already visited"), a `sealed` room ("no longer reachable from the internet"). On success append a `Move` with the corridor's facts. If the room is a pumpkin, `status = 'won'`. If the room has no passable corridor to an unvisited room, `status = 'stuck'`.
- `undo`: pop the last move; recompute `path`, `visited`, `status` from the log. Because everything derived (keys, fog, score) is a function of the log, undo is exact by construction. Undoing the first move returns to `choosing`.
- `restart`: the initial `Run` for the maze.
- `toggle-fog`: sets `fog` for a revealed room or turns it off. Off restores the view exactly (fog is an overlay, not part of the log).
- Replay actions are separate (`replay`), and never touch `moves` or `path`.

State derived from the log (no stored duplicates): `visited`, `keys`, `revealed`, `playerWeight`.

### Fog (`fog.ts`)

`revealed(maze, run) = doors ∪ visited ∪ {current} ∪ { c.to : c is a corridor from current, any state }`. A warded corridor still reveals its target (the player sees the ward and where it leads). It never reveals anything else. Rooms outside `revealed` are drawn as unknown fog tiles with a "?" glyph and no name; the room list says "unrevealed" without a name. After a fix, `revealed` is recomputed on the new maze; sealed rooms are revealed if they were before.

### Keys (`keys.ts`)

Derived from `moves` and the maze: `skeleton` when any visited room has `type === 'identity'`. `cursed` when (a) a visited room is an `identity` with `isAdminEquivalent`, or (b) any move's corridor has `kinds` including `pass-role` or `escalate`. Both read engine data (`node.findings`, edge kinds). The key ring is the list of identity room ids that gave a skeleton key plus a cursed marker with the reason (`admin-equivalent role` or `pass-role step`). Keys never enter `step()`'s rules.

For the Asylum: the step `identity:aws_iam_role.fn -> identity:aws_iam_role.admin` has primary kind `pass-role`, so crossing it gives the cursed key, and entering the admin role (finding `iam:admin-equivalent`) does too.

### Score (`score.ts`)

`playerWeight = sum(move.step.weight)` over `moves` (stored weight of the primary edge, first step included). `par = maze.par`. `difference = playerWeight - par`. `rating`: `perfect` if `playerWeight <= par`, `good` if `<= par * RATING_GOOD_FACTOR` (1.5), else `wandering`. When `maze.par === null`, no rating. The top path scores exactly `par` because the first step's weight equals the engine's `steps[0].weight` of `internet -> entry`, and `totalWeight` is the sum of stored primary weights of the same steps; a test checks it on the three houses and on generated graphs.

### Directions and exits (`directions.ts`)

`exitsOf(maze, run)` lists corridors leaving the current room to unvisited, non-sealed rooms (including `warded`, marked not passable, so the player can see and inspect them). `pickExit(maze, run, dir)`: for `dir` in {up, down, left, right}, take the exits whose route leaves the current room through the side of that direction (a route's side is the side of its port on this room: north, east, south or west), and choose the one with the shortest route (fewest cells), then the smallest room id. A tunnel exit uses the dominant axis of the vector between the two room centres (vertical on a tie). If no exit leaves that way, the move is refused with "no way out that side". This matches what the player sees in the dungeon: pressing right takes a corridor that leaves through the right wall. Pure; used by the keyboard handler and the hook. The DOM exit list uses `exitsOf` unchanged (Tab order, Requirement 11.2).

### Red fog (`red-fog.ts`)

`fogFor(input, maze, run, room)` calls the engine's `blastRadius(graph, room)`, then returns `{ result, rings: Map<hops, Room[]>, hiddenCount, unrevealedCount }`, where `rings` contains only revealed rooms, `unrevealedCount` counts reached rooms that are in the maze but not revealed, and `hiddenCount` counts reached nodes outside the visible set. Names and positions of unrevealed rooms are not exposed. Opacity per ring uses `BLAST_OPACITY` from the analyst tokens (imported, not redefined).

### Replay (`replay.ts`)

`trailOf(maze)` returns the engine's `attackPaths[0]` as an ordered list of `{ from, to, step }` using the engine `PathStep` objects (the Model does not rebuild them). `replay-next` advances an index; the Renderer animates along the route cells between the two rooms when motion is allowed. The replay never changes `Run.moves`. After a fix, `maze.topPath` is the Fix Result's top path, or null.

### Fix overlay (`fix-overlay.ts`)

Input from the shell once a fix is approved:

```ts
interface FixResultInput {
  after: AnalyzedScanResult;                 // from rescanFixed
  afterHops: ReadonlyMap<string, number>;    // engine hopDistances(after.graph)
  removedEdgeIds: readonly string[];         // Validation.edges.removed (edgeKey)
  addedEdgeIds: readonly string[];           // Validation.edges.added
  residualStepKeys: readonly string[];       // FixPlan.residual[].key  (`from>to>kind`)
  numbers: { jewelsBefore: number; jewelsAfter: number; pathsBefore: number; pathsAfter: number; topRiskBefore: number; topRiskAfter: number };  // from Validation, untouched
}
export function applyFix(before: Maze, fix: FixResultInput): Maze;
```

Rules, in order, for every ordered pair `p` of the before maze's rooms and for after-only pairs:

1. Pair has a corridor before and every edge id of it is in `removedEdgeIds`: `warded` (facts from the before corridor).
2. Pair has a corridor before and at least one edge remains: facts are taken from the after graph's collapse (`collapseEdges(after.graph)`), state `maybe` or `open` from the after confidence; then `residual` if `stepKey` of the after primary appears in `residualStepKeys` or in any step of `after.attackPaths`.
3. Pair has no corridor before and an edge in `addedEdgeIds`: new corridor, `state = 'new'`, from the after collapse.
4. A room with no value in `afterHops` is `sealed`, pumpkins included (a pumpkin no door can reach reads as "closed"). Rooms keep `rect` and `ring` from the before maze, and every existing link keeps its route: positions and routes are copied, never recomputed. A `new` corridor on a pair with no link gets a route from `routeLink` on an occupancy rebuilt from the before maze (existing routes are obstacles; it may cross them only at bridge cells); if no route is found it becomes a counted tunnel. A `new` corridor on a pair that already has a link (the other direction) uses that link's route. The tile map is rebuilt with `tileMapFor` from the same rooms and routes. Rooms added by the Fix Result that were not in the before visible set are not added (hidden stays hidden), counted in `hiddenRooms`.

`par`, `topPath`, `riskScore`, `noRoute` come from `after`. `phase = 'after-fix'`. `noRoute` drives the "no winnable route" HUD. The Run is reset (Requirement 9.9), with the notice "The maze changed after the fix. Choose a door again."

A pure function of `(before, fix)`, so "un-approve" is just keeping the before maze: the shell stores both and shows `before` when `fix.approval` is not approved.

## Shared state and Lights on

`analyst/state.ts` gains:

```ts
view: 'maze' | 'analyst';          // default 'maze'
run: Run;                          // lives in app state so it survives the toggle
maze: Maze;                        // derived, memoised: from session (+ approved fix)
```

New actions: `set-view`, `run` (carries a `RunAction`), and the existing `load-ok`, `fix-approve`, `fix-reset` reset `run`. `Maze` is derived in a `useMemo` from `(session, fix approval)`, not stored in the reducer, so the reducer stays serialisable and cheap. `load-failed` leaves `run` and `view` unchanged (Requirement 8.4). Selecting in the maze dispatches the same `select` action as the graph (node id, or edge id = `edgeKey` of the corridor's primary edge, so the analyst view highlights the same edge). A selected node outside the visible set stays in `state.selection`; the maze panel shows "not shown in the maze" (Requirement 8.5).

The Run is kept while `view = 'analyst'` because the shell keeps `run` in the reducer and only unmounts the Phaser canvas (it is recreated from `maze` + `run` on return; Requirement 10.7 asks for a clean destroy). `L` and the "Lights on" button dispatch `set-view`. In the analyst view the same button reads "Lights off".

Layout of the page: the existing top bar and Inspector stay. In `maze` view the centre area shows `MazeView` (canvas + HUD) instead of `GraphView`; the Inspector (Details, Attack paths, Blast radius, Fix) and node list stay as they are, so the same panels show the same selection in both views. The Maze adds a "Haunt" panel (the HUD, move log, key ring, controls) next to the canvas on wide screens and a bottom sheet on narrow screens (reusing the analyst `Dialog`).

## Renderer (Phaser 3)

- `MazeView.tsx` is a client component loaded with `next/dynamic(..., { ssr: false })`; an effect does `await import('../render/boot')` (already in the browser cache after the preload, see "Start screen and preload"). Phaser is absent from the server build and from the analyst view's chunk.
- `boot.ts` creates one `Phaser.Game` (`type: Phaser.AUTO`, `pixelArt: true`, `parent`, `scale.mode = RESIZE`, `backgroundColor` from tokens, `audio.noAudio = true`) and one `MazeScene`. `destroy()` calls `game.destroy(true)` and removes listeners; the effect cleanup calls it (Requirement 10.7).
- **Tilemap:** `MazeScene.create` builds a Phaser `Tilemap` from `maze.tiles` with `this.make.tilemap({ data, tileWidth: 16, tileHeight: 16 })` and one tileset from `tiles/tiny-dungeon.png`. Layers: `ground` (room floor, corridor floor, doorway, bridge) and `walls`. `render/tilemap.ts` is the only place that knows tile indexes: a table `CELL_TILE: Record<CellKind, number>` and `WALL_TILE[wallMask]` (16 entries). The camera zoom is an integer (2x, 3x or 4x) chosen to fit the container, so pixels stay sharp. Doorways use a door tile; bridge cells use a plank tile (if the pack has no bridge tile, a procedural plank texture, listed in `CREDITS.md`). The tile choice is checked by a unit test that every `CellKind` and every wall mask has an index inside the sheet.
- **Art and credits:** floors, walls, doors come from the CC0 Kenney "Tiny Dungeon" sheet (16 x 16), copied into `public/game/tiles/` with its licence text, and listed in `CREDITS.md` with the source URL and the CC0 licence checked on the pack page. Icons (door, pumpkin, keys, ward, bridge marker, fog tile, player marker, plus icon, "?") are procedural shapes drawn into textures in `textures.ts`; where the sheet has a fitting CC0 sprite (a key, a chest) it may be used instead and listed.
- **Rooms:** the rectangle is already floor in the tilemap. On top of it: a type icon, a colour tint from the node-type token (colour plus the icon shape, never colour alone), badges for door and pumpkin, and the text label under the room (name, then type) with a plain sans-serif font and a dark backing so it is readable on any tile.
- **Routes:** corridors are tile floor with walls on both sides (from the tile map). Overlays per link: a thin arrow marker at each direction, placed on the route at one third and two thirds of its length (so two directions never overlap), and a short text tag (`maybe`, `sealed`, `residual`, `new`, `bridge`). Corridor state styling: `open` plain; `maybe` a flickering overlay (static dashed overlay with reduced motion); `warded` ward icon at the middle cell and a dim tint; `residual` the "residual" tag; `new` plus icon and the "new" tag. Choke point bridges: the "bridge" icon and tag at the route's middle cell plus a `choke-point` tint of the route cells (the thick 4 px line is replaced by a coloured overlay; the thing the player reads is the icon and text). Crossing cells are drawn as bridge tiles; the "over" route is the later one.
- **Tunnels:** a dashed straight line between room centres in the `text-muted` colour with the text "tunnel" at its middle; it is part of the link and selectable like a route.
- **Fog of war:** unrevealed rooms are drawn as fog tiles with "?" (no name), and their routes are not drawn (the tile map cells of a route are drawn only when both ends are revealed or its `from` room is the current room: a second tile layer `reveal` hides the other cells with a dark overlay sprite per cell group).
- **Red fog:** a translucent red overlay over fogged rooms (opacity by hop), and the text `hop N` by the label.
- **Ghost trail:** a purple glowing line drawn along the route cells of the top path steps, progressively; with reduced motion each step appears when the user presses Next.
- **Input:** `input.ts` maps key events to Model actions (arrow keys and WASD to `pickExit` and `move`; `Enter` to inspect; `F` to open the Fix tab for the selected corridor's choke point or minimal-fix-set step; `L` to `set-view`; `Escape` to close panels). Pointer: click a room selects it; click a route selects the corridor of the direction nearest the click; double-click on a reachable room tries `move`. The keyboard handler is attached to the canvas container (focusable, `tabindex=0`), so typing in the Fix tab never moves the player. `screenPosition(id)` for tests returns the room centre in page pixels from the camera.
- **Failure:** `boot` is wrapped in try/catch; a thrown error or a missing WebGL context sets `maze-failed` in component state; the shell shows `FallbackNotice` ("The maze could not start in this browser") and switches to the analyst view.

## Start screen and preload

- `StartScreen.tsx` is the first screen: three house cards (name, difficulty, one line) and the upload control; no scan runs until the user chooses. It replaces the "load manor on first load" rule of the analyst view (analyst-view Requirement 2.3 is marked superseded); the existing analyst code keeps `loadPlan` and the reducer, and `initialState` no longer holds a session until a house is chosen (`state.session: ScanSession | null`; screens guard on it, and the reducer ignores session actions while it is null).
- `ui/preload.ts`: `preloadGame()` starts on mount of the start screen inside `requestIdleCallback` (fallback `setTimeout(..., 200)`), skipped when `navigator.connection?.saveData` is true. It does `import('../render/boot')` (the same module the maze view imports, so the bundler gives one shared chunk), then fetches the tilesheet with `fetch(url, { cache: 'force-cache' })` and decodes it into an `Image` that the scene's loader reuses (the scene loader uses the same URL so the browser cache serves it). The promise is stored in a module-level variable so a second call returns it (no second download).
- When a house is chosen: `loadPlan` runs as now; the maze mounts as soon as the scan finishes. If `preloadGame()` has not resolved, the shell shows "Loading the maze" until it does. A failed preload is retried once on choice, and then the fallback (Requirement 10.6) applies.
- Next.js: `MazeView` is a dynamic import, so the `next/dynamic` loader is also triggered by the preload (it calls `MazeView.preload?.()` equivalent: `import('./MazeViewImpl')`, which has the same module id).
- The preload is measured in Playwright: requests for the Phaser chunk and the tilesheet happen while the picker is shown, and none after choosing a house.

## DOM panels (the accessible mirror)

- **HUD:** current door and room, hop depth, key ring (text), score (weight, par, difference, rating), phase ("before fix" or "after fix"), "N rooms not shown", "N bridges not shown", menace level (engine `risk.score`, shown as information). Buttons: Restart, Back, Watch the ghost (disabled with a reason when `noRoute`), Red fog, Lights on.
- **Exit list:** buttons for the current room's exits with kind, technique and state text; disabled with the refusal reason for a ward.
- **Move log:** ordered list, one entry per move: from, to, kind(s), technique, confidence, logged, evidence (file:line, statement in a `<pre class="whitespace-pre-wrap">`).
- **Room list:** table with name, type, door, pumpkin, revealed or not, sealed; selects on Enter, same selection as everywhere.
- **Live region:** `aria-live="polite"` text for every result and refusal (`notice`), the win message, the replay step, and the fix result.
- All strings pass through the analyst `displayText`; React escapes them; Phaser `Text` objects do not interpret markup.

## Theme (`theme.ts`)

Typed table `THEME: Record<ConceptId, { name: string; icon: string; label: string }>` with the rows of the steering mapping (haunted door, ghost trail, golden pumpkin, red fog, skeleton key, cursed key, garlic ward, bottleneck bridge, menace level, flickering corridor, and "N rooms not shown"). The Renderer and the HUD import display names only from here. A test checks every row of the steering table that this game uses has an entry, and that concept ids are engine terms (`entryPoint`, `attackPath`, `crownJewel`, `blastRadius`, `chokePoint`, `fixApplied`, `riskScore`).

## Test hook

`test-hook.ts` is imported only behind `process.env.NEXT_PUBLIC_E2E === '1'` (Next inlines the value at build time, so the branch and the module drop out of a normal build, as the analyst hook does). It extends `window.__hcTest` with a `maze` object of read-only getters:

```ts
window.__hcMaze = {
  rooms(): { id: string; c: number; r: number; w: number; h: number; revealed: boolean; state: RoomState; isDoor: boolean; isPumpkin: boolean }[];
  corridors(): { id: string; from: string; to: string; state: CorridorState }[];
  links(): { a: string; b: string; cells: number; tunnel: boolean; bridges: number }[];   // drawn routes
  tunnels(): number;
  tileCounts(): Record<string, number>;     // count of each cell kind in the tile map
  player(): { room: string | null; status: Run['status']; visited: string[] };
  keys(): { skeleton: string[]; cursed: boolean };
  log(): { from: string; to: string; kind: string; technique: string }[];
  score(): { playerWeight: number; par: number | null; rating: string | null };
  phase(): 'before' | 'after-fix';
  noRoute(): boolean;
  animations(): boolean;                 // false under prefers-reduced-motion
  hidden(): { rooms: number; bridges: number };
  // Same Model actions as keyboard and pointer; no setter for state.
  chooseDoor(id: string): void;
  move(direction: 'up' | 'down' | 'left' | 'right'): void;
  moveTo(id: string): void;
  screenPosition(id: string): { x: number; y: number } | null;   // for pointer tests
};
```

The hook calls the same dispatch the keyboard calls. The existing analyst test that checks the hook is absent in a normal build is extended to `maze`.

## Error handling

| Case | Behaviour |
| --- | --- |
| Phaser import fails, no WebGL/canvas | `FallbackNotice` and analyst view; page keeps working |
| Engine scan has no attack path | `noRoute`: maze shows doors and jewels, HUD says no route, Run can choose a door and explore but cannot win; no par |
| Visible set empty (graph with only `internet`) | Empty-state message "no rooms to show", analyst view link |
| `rescanFixed` returns `{ ok: false }` | The maze keeps the before state and shows the reason in the HUD; the Fix tab already shows the failed validation |
| Move refused | `notice` set, announced in the live region, Run otherwise unchanged |
| Selected node not in the maze | Panel text; selection preserved |
| Stale approval (plan edited after approval) | Existing reducer drops the approval, so the shell shows the before maze again |

## Testing

Vitest in `apps/web` (jsdom only where a component is rendered; the Model tests run in plain Node):

- **Layout:** determinism under shuffled nodes/edges (same `TileMap` bytes, same rooms, same routes), no overlaps (2 free tiles between rooms), inside the grid, doors on the outermost normal ring and pumpkins on ring 0, same output twice. Performance test (40 rooms from a 500-resource plan, median of 5, under 300 ms; was best of 3 under 150 ms, changed because single runs were flaky on a loaded machine).
- **Routes:** every link has exactly one route; every route is a 4-connected path of free cells from a port of each room, ending at the right rooms; no route cell is inside a room; routes share a cell only at a `bridge` cell, and a bridge cell is entered and left straight, at a right angle to the other route, and is never a turn, a port or next to a port; ports are used at most once; walls surround every floor cell and every wall touches a floor cell. Tunnels: each house has `tunnels === 0`; a fixed set of dense generated graphs (seeded, committed as data in the test) is routed and its tunnel count is compared with a stored bound, so a routing regression shows up as a test failure; every tunnel link is flagged and the only link without route cells.
- **Tiles:** every `CellKind` and every wall mask maps to a tile index inside the sheet (`render/tilemap.ts`).
- **Corridors and links:** every corridor is a collapsed engine step, every edge between two rooms (not self-loop) is in exactly one corridor, `links` equals the corridors, both directions appear on one link.
- **Run (fast-check):** generate graphs with the engine's analysis arbitraries (reuse `packages/engine/test/properties/analysis-generators.ts` if exported through a test helper; otherwise copy the generator into `apps/web/test`, not into engine src). Property: any random sequence of `RunAction`s leaves the run valid: `path` is a walk over passable corridors, no repeats, `status` consistent, `undo` after any move equals the previous state, `restart` equals the initial run.
- **Fog:** `revealed` is a subset of doors ∪ visited ∪ current ∪ one-corridor neighbours, for random runs.
- **Top path is winnable:** for each house and for generated graphs with at least one path, replaying `attackPaths[0]` steps (`choose-door` then `move`s) wins and the score equals par.
- **Visible set:** size <= `MAX_ROOMS` unless the top path alone exceeds it, top path included, no `internet`, hidden count right.
- **Keys:** the Asylum cases from Requirement 14.1.11, plus a plain identity-only case and a generated graph where `isAdminEquivalent` nodes always give the cursed key.
- **Fix overlay:** Asylum with the real fix from `proposeFixes` and `rescanFixed`: warded set equals `Validation.edges.removed` exactly; `new` corridors equal `edges.added`; rooms keep positions (deep equal on `x`, `y`); sealed rooms are exactly those with no after hop distance; no path left means `noRoute` and an unwinnable maze (walk every corridor sequence by search in the test, not in the Model). A synthetic case with an `added` edge covers `new`.
- **rescanFixed:** equals the Validation's after numbers, never throws on a stale or invalid plan.
- **Constants and theme:** `constants.ts` equals the steering table (parsed from `game-design.md`); wording test.
- **Mutation checks:** done manually once and recorded in the tasks.

Playwright (`apps/web/e2e/maze.spec.ts`), against the E2E build as the analyst tests do:

1. Each house: the room, door and pumpkin counts from `window.__hcMaze` equal an oracle computed in the test process (engine `scan` + `listEntryPoints` + `listCrownJewels`, and the visible set rule counted from the engine's `attackPaths`).
2. Asylum keyboard play: choose the door by hook, then play arrows/WASD along the engine's top path using `expected.json` (so the test knows the nodes) by calling `pickExit` outputs through key presses; assert the win panel, player weight equals par 10 or 11 (from `expected.json`), and the key ring shows the cursed key.
3. Asylum fix: open Fix tab, select the top choke point, check and approve (as the existing fix test does); the maze shows wards (`corridors()` has `warded`), `noRoute` true, "Watch the ghost" disabled; rooms keep their positions; reset restores the before maze.
4. Lights on: select a node in the maze, press `L`, the Inspector shows the same node and the graph has it selected; press `L` back, the Run position is unchanged.
5. Reduced motion: `page.emulateMedia({ reducedMotion: 'reduce' })`, `animations()` false, ghost replay steps on Enter.
6. Failure fallback: a query flag handled only in E2E builds (`?maze=fail`) makes `boot` throw; the fallback notice and analyst view appear.
7. The hook is absent in the normal build.
8. No console errors, no request leaving localhost.
9. Start screen: the first screen is the picker and no scan has run (the hook reports no session); while it is shown the Phaser chunk and the tilesheet are requested; after choosing a house no further request for them is made; with a throttled network the "Loading the maze" status shows and the maze then appears; with the preload blocked (route aborted) the retry and then the fallback notice work.
10. Visual spot check with the Playwright MCP server (screenshots of the Manor, the Asylum mid-play, the Asylum after fix), not part of CI.

## Requirement coverage

| Requirement | Design section |
| --- | --- |
| 1 Separation | Overview, Architecture, Files, Renderer |
| 2 Layout | Visible set, Layout |
| 3 Haunt mode rules | Run and moves, Fog, Keys |
| 4 Score | Score |
| 5 Watch the ghost | Replay, Renderer |
| 6 Red fog | Red fog |
| 7 Choke points | Layout (choke lookup), HUD, Renderer |
| 8 Shared state, Lights on | Shared state and Lights on |
| 9 After a fix | Engine additions, Fix overlay |
| 10 Phaser rendering | Renderer, Error handling |
| 11 Accessibility | Directions and exits, DOM panels, Renderer input |
| 12 Art and credits | Renderer (art), Files |
| 13 Safety | DOM panels, Renderer |
| 14 Tests | Testing, Test hook |
| 15 Optional | Not designed (marked optional) |
| 16 Start screen and preloading | Start screen and preload |

## Decisions and risks

- **Rules vs. security results.** The Model's rules (passable, revealed, score, keys) are game rules over engine data. The one place that could become security logic is "which corridor is residual / warded / new / sealed": all four read engine results (`Validation.edges`, `FixPlan.residual`, `after.attackPaths`, `hopDistances(after.graph)`), never the Model's own search.
- **`rescanFixed` shares code with `validateFixes`** so the maze and the Fix tab cannot disagree; a test pins them together.
- **The dungeon layout is a heuristic, not a planar drawing.** Rooms sit on square rings; routes avoid each other and cross only at bridge cells. Median ordering reduces crossings. Dense graphs (many links per room) can run out of ports or free cells; those links become counted tunnels, and the test on dense generated graphs keeps that number visible. If a house ever shows a tunnel, the fix is in the router or the grid values (more ports, a larger `RING_GAP`), not in the test.
- **Port count limits a room's degree.** A room has 10 ports; a room with more than 10 links sends the extra links through tunnels. The layout test records the highest room degree of each house.
- **Tile art fit.** The Kenney "Tiny Dungeon" sheet is used only for floor, wall (a 16-entry mask table), door and, if present, plank tiles. If the sheet lacks a usable wall set, `render/tilemap.ts` falls back to procedural wall tiles drawn in `textures.ts` (listed in `CREDITS.md`); the Model does not change.
- **Integer arithmetic** (no trigonometry) keeps the tile map identical across JS engines; the visible-set order uses `compareStrings`, never locale sort.
- **Phaser in tests.** Phaser needs a canvas, so Model and DOM-panel logic stay outside it and Playwright covers the renderer through the hook.
- **Bundle size.** Phaser is large (about 1 MB minified). It loads only on the maze view (dynamic import) and is preloaded in idle time while the start screen is shown (Requirement 16), so choosing a house does not wait for it on a normal connection; the 2 s budget (Requirement 10.5) is measured from the house click in Playwright with the preload finished, and a throttled-network run checks that the "Loading the maze" status shows instead of a blank page.
- **Large top path.** A top path with more than `MAX_ROOMS` nodes breaks the cap by design to keep the winnable-route property; the HUD says so.
- **Pumpkin that is also a door:** drawn in the sanctum, selectable as a door; choosing it is an immediate win (one-step path). Documented, tested with a generated graph.

## Revisions after implementation

These replace the matching statements above (the steering table, `game-design.md`, is the authority).

- **Compact layout.** Rings start at `h_k = h_(k-1) + MIN_RING_GAP` (2) and grow only where needed. `RING_GAP` and the lane-based gap are gone. Each ring starts a quarter turn further round than the one outside it; a room that would sit closer than `MIN_ROOM_GAP` to a placed room slides along its outline before the ring grows; links with no route grow the outer ring of their ends (at most 12 rounds, stopping at the first round that does not reduce the unrouted links). Sizes: Manor 28 x 16, Asylum 25 x 27, Possessed Lab 45 x 41.
- **Camera.** A maze that fits at 1.5x or more is shown whole. Otherwise, while choosing an entry point the camera is fitted to the entry points (at least 1.5x, centred on the keyboard-focused entry when they do not all fit); once the run starts it follows the player's room at 2x.
- **Minimap.** `ui/Minimap.tsx` draws the whole tile map dimmed, revealed rooms bright, entry points outlined, and the player's room in the accent colour, in the corner of the maze view. It is decoration (`aria-hidden`); the room list and HUD carry the same facts as text. It shows the layout of unrevealed rooms (not their names).
- **Test hook** is `window.__hcMaze` (the graph view replaces `window.__hcTest`), with `viewAll()` and `zoom()` added.
- **Camera scope.** Double-click to move was not built; a click on a reachable room moves.
- **Layout budget.** The 40-room layout test allows 300 ms (median of 5), not 150 ms (best of 3): single runs were flaky on a loaded machine. Requirements, design and tasks now say 300 ms everywhere. The test is `layout.test.ts`, "is quick".
- **Browser storage.** The "no `localStorage`" rule of the safety test now has one exception: `ui/storage.ts` keeps four preference flags (`hauntedcloud:intro-seen:v1`, `coach-seen`, `reduce-motion`, `sound`). It never touches an upload or a plan, and works in memory when storage is blocked. The test lists the four keys. This came with the `game-feel` spec.
- **Optional extras.** Sound (18.3) was built in `game-feel` P3. Exorcist mode and the leaderboard are deferred.
- **Accessibility (15.2)** is done: 44 px targets (`min-h-11`), `aria-label` on the maze, the focus ring added by `game-feel` P0, and the glossary in the help dialog as the key legend.
- **Mutation testing of the tests** found two problems in the tests themselves: an oracle that called the code it checked, and a script that counted a failed build as "no test caught it". Both were fixed (`apps/web/scripts/mutate.ps1`, `mutate-e2e.ps1`).
