# Requirements Document

## Introduction

The `maze-game` feature is the playable maze in `apps/web`. It turns the engine's output for the loaded cloud (`ScanResult` with attack paths, choke points and minimal fix set, `blastRadius`, `hopDistances`, and the remediation validation) into a maze, and lets the user play the attacker ("Haunt mode"): enter through an entry point, move along attacker edges, and try to reach a crown jewel. Every move shows the real technique, kind and evidence of the step. After a fix is approved in the Fix tab, the maze rebuilds from the engine's re-scan and shows which corridors are sealed.

The game displays engine results and never computes security results. A pure TypeScript model (layout, player state, moves, fog, win and lose, scoring) holds all game rules; Phaser 3 only renders it and forwards input.

Scope: `apps/web/src/game/` (model, theme, Phaser scene, HUD), the "Lights on" toggle and shared state with the analyst view, one small engine addition (the re-scanned result of a fix plan), tests (Vitest unit and property tests, Playwright), `CREDITS.md`, and the read-only test hook.

Non-goals: Exorcist mode, leaderboard and sound effects (optional, marked `*`), Reality-mode specifics beyond reusing the same views for an uploaded plan, Bedrock narration, any change to analysis results, any server code, any write to a cloud account.

Constraints: `.kiro/steering/game-design.md` (theme mapping, layout, modes, tokens, accessibility, and its "Maze game values" table, which is the single source for the constants below), `structure.md` (`apps/*` import the engine only through `@hauntedcloud/engine`; Halloween names only in the UI layer, mapped in `apps/web/src/game/theme.ts`), `tech.md` (engine runs in the browser, offline-first, Phaser 3), `safety.md` (read-only, uploads in memory only, no real secrets, LLM never decides findings).

## Glossary

- **Maze**: the game board built from one Scan Session. Rooms are graph nodes; corridors are attacker edges.
- **Room**: a node shown in the Maze. **Door**: a Room that is an engine Entry Point. **Pumpkin**: a Room that is an engine Crown Jewel. (UI names: haunted door, golden pumpkin; see `theme.ts`.)
- **Corridor**: all engine edges between one ordered node pair, collapsed as in an attack path step (primary edge first).
- **Corridor state**: `open`, `maybe`, `warded` or `residual` (see `game-design.md`).
- **Visible set**: the nodes shown, chosen by the rule in `game-design.md` (`MAX_ROOMS`). **Hidden rooms**: nodes outside it.
- **Run**: one play of Haunt mode from choosing a Door to a win or a give-up.
- **Par**: `totalWeight` of the top listed attack path (`attackPaths[0]`).
- **Model**: the pure TypeScript game model in `apps/web/src/game/model/`.
- **Renderer**: the Phaser 3 code that draws the Model and forwards input.
- **Lights on**: the toggle that switches between the Maze and the analyst view.
- **Fix Result**: the engine's re-scan of the patched model after a fix plan is approved (Requirement 9).
- **Engine Output**: anything returned by `@hauntedcloud/engine`.

## Requirements

### Requirement 1: Separation of model, renderer and engine

**User Story:** As a developer, I want the game rules in a pure model, so that they can be tested without a canvas and the game can never invent security results.

#### Acceptance Criteria

1. THE Model SHALL live in `apps/web/src/game/model/`, be written in strict TypeScript, and SHALL NOT import Phaser, React, the DOM or any Node-only API.
2. THE Model SHALL take engine output as input (a `ScanSession` as defined by the analyst view, plus optional Fix Result) and SHALL NOT compute entry points, crown jewels, hop distances, attack paths, blast radius, choke points or fix results itself. It SHALL call the engine's functions or read the engine's fields.
3. THE Renderer SHALL only draw Model state and translate input into Model actions; it SHALL NOT hold game rules.
4. THE Renderer SHALL be loaded client-side only, by a dynamic import with `ssr: false`, and Phaser SHALL NOT appear in the server render or in the analyst view's bundle.
5. THE game code SHALL import the engine only from `@hauntedcloud/engine`. THE engine SHALL NOT import from `apps/*`.
6. Halloween names SHALL appear only in `apps/web/src/game/theme.ts` and in render labels that read from it. THE Model, the state code and the shared state SHALL use engine terms (`entryPoint`, `crownJewel`, `attackPath`, `blastRadius`, `chokePoint`). A test SHALL grep `game/model/` and `src/analyst/` for the themed words in `theme.ts`.
7. Every constant in the "Maze game values" table of `game-design.md` SHALL be defined once, in `apps/web/src/game/model/constants.ts`, and a test SHALL check the module against that table.

### Requirement 2: Deterministic maze layout

**User Story:** As a player, I want the same cloud to always give the same maze, so that I can learn it, share a screenshot and compare results.

#### Acceptance Criteria

1. THE Model SHALL build a Maze layout from a Scan Session with a pure function: the same engine output SHALL give a byte-identical layout (room positions, corridor list, order), whatever the order of nodes and edges in the input.
2. THE Visible set SHALL follow the rule in `game-design.md`: nodes of the listed attack paths in listed order while the total stays at or under `MAX_ROOMS` (the first path is always included whole), then 1-hop neighbours in hop-distance then id order until `MAX_ROOMS`. The `internet` node SHALL NOT be a Room.
3. WHEN there are hidden rooms, THE HUD SHALL show their count ("N rooms not shown"); WHEN there are none, it SHALL say all rooms are shown.
4. THE maze SHALL be a dungeon on an integer tile grid. Rooms SHALL be equal-size rectangles (`ROOM_W` x `ROOM_H` tiles) placed on concentric square rings by the engine's `hopDistances` value: Doors on the outermost wall, Pumpkins in the centre sanctum, other Rooms on the rings between by hop distance. A node with no distance SHALL go to an extra outermost ring marked "unreachable". The grid values (`TILE_SIZE`, `ROOM_W`, `ROOM_H`, `RING_GAP`, `MARGIN`, ports, routing costs) are those of the "Maze game values" table in `game-design.md`.
5. THE tie-breaking order inside a ring SHALL be derived from a seed, the FNV-1a hash of the sorted ids of the Visible set, so the layout does not depend on iteration order or `Math.random`. THE layout and routing SHALL use only integer arithmetic (no trigonometry), so the tile map is identical on every JavaScript engine.
6. EVERY Corridor SHALL correspond to at least one engine edge between the same ordered node pair, and EVERY engine edge between two Rooms SHALL be in exactly one Corridor (self-loops excepted: the engine ignores them for paths). The Corridor SHALL carry the engine's primary technique, kind, weight, confidence, evidence and `logged` value for the pair, and the list of all collapsed kinds, unchanged.
7. WHEN two Rooms have engine edges in both directions, THE Model SHALL keep two one-way Corridors and SHALL expose one Link for the pair (`links`, a pure projection) that the Renderer draws as a single corridor route with an arrow and a label for each direction. No two routes SHALL exist for one node pair. Selecting the Link selects the Corridor of the direction clicked (or the focused one for keyboard), and a move still uses only the one-way Corridor.
8. Rooms SHALL NOT overlap (at least 2 free tiles between rooms), and every Room SHALL lie inside the board bounds, for any Visible set up to `MAX_ROOMS`.
9. EVERY Link SHALL have exactly one corridor route: an orthogonal, one-cell-wide, 4-connected path of free grid cells from a port of one Room to a port of the other, with wall tiles along both sides. A route SHALL NOT pass through a Room (rooms are obstacles). Routing SHALL be deterministic: the same graph SHALL give the same tile map, byte for byte, with ties broken by cost, insertion order and direction order.
10. WHERE two routes must cross, THE crossing SHALL be one cell, straight through, at a right angle, and that cell SHALL be a `bridge` cell. A cell SHALL be shared by two routes only as a bridge cell.
11. IF no route can be found for a Link, THEN THE Model SHALL fall back to a straight connection between the two rooms' centres, marked `tunnel` (dashed, labelled "tunnel", no walls), and SHALL count it in `maze.tunnels`. THE three haunted houses SHALL have zero tunnels.
12. THE layout and routing SHALL be computed in under 300 ms (median of 5 runs) for a 40-room maze built from a 500-resource plan, excluding the engine scan. (Changed from 150 ms, best of 3: single runs were flaky on a loaded machine.)

### Requirement 3: Haunt mode rules

**User Story:** As a player, I want to play the attacker with simple rules, so that the maze teaches how a real attack chain works.

#### Acceptance Criteria

1. A Run SHALL start with the player choosing one Door among the Doors in the Visible set. Choosing a Door counts as the first step (`internet` to that node) and SHALL show that step's technique, kind and evidence.
2. THE player SHALL be able to move from the current Room to another Room only along a Corridor whose `from` is the current Room and whose state is `open`, `maybe` or `residual`. A move into a `warded` Corridor, along a non-existent Corridor, or against a Corridor's direction SHALL be refused with a message saying why, and SHALL NOT change the Run.
3. Fog of war: the Model SHALL reveal only the Doors, the Rooms already visited, the current Room and the Rooms reachable by one Corridor from the current Room. No other Room SHALL be revealed. Revealed Rooms SHALL stay revealed for the Run.
4. WHEN the player enters a Room that is a Pumpkin, THE Run SHALL end as a win and the Model SHALL record the path taken.
5. WHEN the current Room has no Corridor to an unvisited Room, THE HUD SHALL say the player is stuck and offer "Back" (undo the last move) and "Restart". Undo SHALL restore the previous state exactly, including the score and the keys.
6. Entering an `identity` Room SHALL add a skeleton key to the key ring. THE cursed key SHALL be added when the player enters an `identity` Room whose node has the finding `iam:admin-equivalent` (the engine exports the constant `IAM_ADMIN_EQUIVALENT`; this spec adds that export to the engine index), OR crosses a step whose collapsed edges include kind `pass-role` or `escalate`. Keys are display only and SHALL NOT change which moves are allowed. THE Model SHALL read the finding and the edge kinds from engine output and SHALL NOT infer admin rights itself.
7. A `maybe` Corridor (conditional edge) SHALL be passable, flickering and labelled "maybe", and SHALL be listed as conditional in the move log.
8. EVERY move SHALL append to the move log: from, to, kind, MITRE technique id (or `OWASP LLM01` as the engine gives it), confidence, `logged` (yes, no, unknown) and evidence (file, line, statement), all taken from the engine step. A `0` or missing line SHALL read "line unknown".
9. A Run SHALL NOT revisit a Room (the engine's paths repeat no node); moving to a visited Room SHALL be refused.

### Requirement 4: Score and par

**User Story:** As a player, I want to know how my route compares with the real best route, so that the score is meaningful and honest.

#### Acceptance Criteria

1. THE player weight SHALL be the sum of the stored weights of the primary edges of the steps taken, including the first step into the chosen Door, as defined in `game-design.md`.
2. WHEN a Run is won, THE HUD SHALL show the player weight, Par (the `totalWeight` of `attackPaths[0]`), the difference, and a rating (`perfect`, `good`, `wandering` with the constants of `game-design.md`).
3. THE Model SHALL NOT recompute Par: it SHALL read it from the engine's attack path list. WHEN the list is empty (no path exists), THE HUD SHALL say there is no route to a Pumpkin, the Run cannot be won, and no Par is shown.
4. THE score SHALL NOT include any computed risk: the HUD MAY show the engine's `risk.score` of the top path as the "menace level" for information only.

### Requirement 5: Watch the ghost

**User Story:** As a player, I want to watch the engine's best route, so that I can see what I missed.

#### Acceptance Criteria

1. THE Maze SHALL have a "Watch the ghost" control that replays `attackPaths[0]` (nodes, steps in order) as an animated trail from the Door to the Pumpkin.
2. EACH replayed step SHALL show the same technique, kind and evidence panel as a manual move, from the engine's step.
3. THE replay SHALL NOT change the player's Run or score. A replay MAY be started during a Run and SHALL end by returning to the Run's state.
4. WHEN `prefers-reduced-motion` is set, THE replay SHALL step on user input (Next step button or Enter) with no animation.
5. THE top path SHALL always be a winnable route in the Maze: every node of `attackPaths[0]` SHALL be a Room and every step a passable Corridor in a freshly built Maze.

### Requirement 6: Red fog (blast radius)

**User Story:** As a player, I want to see how far an attacker gets from any room, so that I understand the damage of one compromise.

#### Acceptance Criteria

1. FROM any revealed Room, THE player SHALL be able to turn on red fog. THE Model SHALL call the engine's `blastRadius(graph, room)` and display its `nodes` ring by ring (`hops` 1, 2, 3...), using the opacity constants `BLAST_OPACITY`.
2. THE hop number SHALL be written as text on each fogged Room (never colour alone) and in the panel with the count of reached nodes, `totalSensitivity` and reached crown jewels, all from the engine.
3. WHEN reached nodes are outside the Visible set, THE panel SHALL say how many are not shown.
4. Red fog SHALL NOT reveal Rooms beyond fog of war: it SHALL show the counts for hidden or unrevealed Rooms and SHALL NOT show their names or positions until revealed.
5. Turning fog off SHALL restore the previous view exactly.

### Requirement 7: Choke points (bottleneck bridges)

**User Story:** As a player, I want to see the one fix that closes the most routes, so that the game leads to a real defence.

#### Acceptance Criteria

1. THE Maze SHALL mark each engine choke point step that is in the Visible set (`chokePoints.edges`) as a bottleneck bridge, with the engine's label ("closes X of Y paths"), `fix` text and fix cost, taken unchanged.
2. A bridge SHALL be identifiable by an icon and a text label, not by colour alone, and SHALL be selectable like any Corridor.
3. A choke point step outside the Visible set SHALL be counted in the HUD ("N bridges not shown").
4. THE bridge panel SHALL have a "Fix this" action that opens the Fix tab with that step selected (same action as the analyst view), and SHALL NOT edit any file or cloud resource.

### Requirement 8: Shared state and Lights on

**User Story:** As an analyst, I want to flip between the maze and the plain view without losing my place, so that the game and the tables show the same facts.

#### Acceptance Criteria

1. THE Maze and the analyst view SHALL share one state: the Scan Session, the selected node or edge, the open tab and the Fix state. Selecting a Room or Corridor in the Maze SHALL select the same node or edge in the analyst view, and the reverse.
2. A "Lights on" toggle SHALL switch from the Maze to the analyst view and back. THE toggle SHALL NOT reload the page, SHALL NOT rescan, and SHALL keep the Scan Session, the selection, the tab and the Fix state. THE current Run (position, visited rooms, keys, log, fog toggle, replay) SHALL also be kept while the maze is hidden.
3. THE Maze SHALL be the default view after picking a house (Requirement 16 defines the first screen), AND "Lights on" SHALL be reachable by keyboard (`L`) and by a labelled button.
4. WHEN a different house or upload is loaded, THE Run, selection and Fix state SHALL be cleared and the Maze rebuilt. A failed load SHALL leave the previous Maze and Run unchanged.
5. A selected node that is not in the Visible set SHALL still be selected in the shared state, and the Maze SHALL say it is not shown.
6. THE Maze SHALL work for an uploaded plan the same way as for a built-in house (Reality mode: same views, no separate code path).

### Requirement 9: After a fix (garlic wards and residual steps)

**User Story:** As a defender, I want the maze to show what my approved fix closed and what is still open, so that the defend loop ends in a visible result.

#### Acceptance Criteria

1. THE engine SHALL expose the re-scanned result of a fix plan (`rescanFixed(context, plan)` in `packages/engine/src/remediation/`, built from the same code as `validateFixes`, no new analysis). It SHALL return the `AnalyzedScanResult` of the patched model, or the reason it could not be built, and SHALL NOT throw. THE engine index SHALL also export the existing `collapseEdges`, `edgeDetail` and `IAM_ADMIN_EQUIVALENT`, so the Model builds Corridors with the engine's own collapse rule (primary edge, confidence) instead of its own.
2. WHEN a fix is approved in the Fix tab, THE Maze SHALL rebuild from the Fix Result while keeping every Room at the position it had before the fix (the layout comes from the pre-fix scan, so the player recognises the maze).
3. A Corridor removed by the fix (present before, absent after, per the engine's `edges.removed` in the Validation) SHALL be in state `warded`: garlic ward icon, text "sealed by fix", impassable (Requirement 3.2).
4. A Corridor still present after the fix that the engine lists on an attack path or as a residual step of the plan (`residual` in the FixPlan) SHALL be in state `residual`, labelled "residual", and SHALL stay passable.
5. A Corridor that exists only after the fix (an edge in the Validation's `edges.added`, the engine's `adds-edge` result) SHALL be in state `new`: passable, with a plus icon and the text "new after fix". IF the Fix Result has an edge between two Rooms that had no Corridor before, THE Model SHALL add that Corridor in state `new` (the Rooms keep their positions).
6. A Room that is in the pre-fix Maze but is no longer reachable from any Door in the Fix Result (it has no `hopDistances` value after the fix) SHALL have Room state `sealed`: it stays visible at the same position with a ward icon and the text "sealed", it SHALL NOT be enterable, and the room panel SHALL say it is no longer reachable from the internet. `sealed` is read from the Fix Result's `hopDistances`, not computed by the Model.
7. WHEN no listed attack path remains in the Fix Result, THE HUD SHALL say no winnable route remains, "Watch the ghost" SHALL be disabled with the reason, and the before and after numbers from the Validation (reachable crown jewels, paths, top risk) SHALL be shown.
8. WHEN a route still remains, THE Maze SHALL keep it playable and "Watch the ghost" SHALL replay the Fix Result's top path.
9. A Run in progress when a fix is approved SHALL be reset to the Door choice (the Run's earlier corridors may no longer exist), with a message saying so.
10. Un-approving, resetting the fix, or loading another plan SHALL restore the pre-fix Maze.
11. THE Maze SHALL NOT apply a fix itself: it displays the approval made in the Fix tab (`safety.md`: fixes are patches for human review).

### Requirement 10: Phaser rendering and input

**User Story:** As a player, I want a clear, responsive maze, so that I can read it and play it on a laptop or a phone.

#### Acceptance Criteria

1. THE Renderer SHALL draw the Model with Phaser 3 as a dungeon: a Phaser tilemap for floors, walls, doorways and bridge cells (cell kinds come from the Model's tile map; the Renderer only maps a cell kind and wall mask to a tile), plus sprites for the player marker, icons, fog tiles, wards, the ghost trail and labels. It SHALL redraw from Model state only.
2. EVERY Room SHALL have an icon and a text label (name, and type) in addition to its fill; every Corridor state SHALL have a distinct line style or icon and a short text tag (`maybe`, `sealed`, `residual`, `bridge`). Colour SHALL never be the only carrier.
3. Colours SHALL come from the tokens of `game-design.md` (`tokens.ts`), with no hard-coded hex value in game code. Evidence text SHALL be shown in a normal DOM panel with the readable sans-serif font, not drawn in the canvas; the pixel font is for headings only.
4. THE canvas SHALL scale to its container, SHALL support pointer selection of a Room or Corridor, and SHALL have an `aria-label` and a text alternative (the same facts as a DOM list of Rooms and moves, see Requirement 11.5).
5. THE first render of the Maze SHALL appear within 2 seconds of choosing a house on a mid-range laptop, offline.
6. IF Phaser or WebGL cannot start, THEN THE app SHALL show a message and the Lights on view, and SHALL NOT crash or show a blank page.
7. Destroying the Maze (house change, Lights on) SHALL release Phaser resources (no leaked game instance or listeners).

### Requirement 11: Accessibility

**User Story:** As a player with different needs, I want to play without a mouse, without relying on colour and without motion, so that the game is usable by everyone.

#### Acceptance Criteria

1. Keyboard play: arrow keys and WASD SHALL move to the nearest passable adjacent Room in that direction; `Enter` SHALL inspect the current or focused Room or Corridor; `F` SHALL open the Fix tab for the selected step; `L` SHALL toggle Lights on; `Escape` SHALL close panels. A key legend SHALL be visible and in the DOM.
2. WHEN more than one Corridor leaves in the same direction, THE Model SHALL pick deterministically (nearest by layout distance, then id) and a Tab-order list of the current exits SHALL let the player choose any of them.
3. `prefers-reduced-motion` SHALL disable the ghost animation, the flicker, camera tweens and any pulsing; a state change SHALL then appear at once.
4. EVERY move result and error ("sealed by fix", "not connected", "already visited", "you win") SHALL be announced in an `aria-live` region.
5. A DOM panel SHALL list the Rooms (name, type, door, pumpkin, revealed or not) and the move log as text, so a screen reader can follow the Run without the canvas.
6. All controls SHALL have visible text or `aria-label`, 44 px touch targets on narrow screens, and a visible focus ring; contrast of every text colour SHALL meet WCAG 2.2 AA (reusing the existing contrast test). The page SHALL NOT claim full WCAG conformance (needs manual assistive technology testing).
7. Sound SHALL be off by default; if any sound exists, a toggle in settings SHALL control it and no sound SHALL play before the user turns it on.

### Requirement 12: Art, sound and credits

**User Story:** As a maintainer, I want every asset to be free to use, so that the project has no licensing risk.

#### Acceptance Criteria

1. ALL art SHALL be original, procedurally drawn shapes, or CC0. THE dungeon tiles SHALL come from a CC0 tilesheet (Kenney "Tiny Dungeon", 16 x 16, CC0, verified on its page) bundled with the app; icons MAY be procedural. No copyrighted characters or assets SHALL be used.
2. `apps/web/src/game/CREDITS.md` SHALL list every asset, its author, source URL and licence, or state that all art is procedural. A test SHALL fail when a file under `apps/web/public/game/` is not listed.
3. THE app SHALL work with no network after the page assets are loaded (assets bundled).
4. NO real secrets or customer data SHALL appear in any asset or in the maze text (`safety.md`); resource names come only from the plan.

### Requirement 13: Safety and trust of displayed text

**User Story:** As a user, I want the maze to treat my plan's strings as untrusted text, so that a crafted name cannot attack me.

#### Acceptance Criteria

1. ALL plan-derived strings (node names, tags, evidence statements, file names) SHALL be rendered as text only, in the DOM panels through React and in the canvas through Phaser text objects (no HTML rendering of those strings).
2. THE game SHALL NOT store anything in `localStorage`, `sessionStorage`, `IndexedDB`, cookies or a URL (uploads stay in memory, `safety.md`). A leaderboard, if added, is a separate decision.
3. THE game SHALL make no network request after load, and SHALL NOT execute or evaluate any LLM output (the narrator, if present, only explains).
4. A Redacted Value SHALL NOT appear in the Maze or its panels (the Model reads only engine output).

### Requirement 14: Tests

**User Story:** As a maintainer, I want the rules locked by tests, so that the game cannot drift from the engine.

#### Acceptance Criteria

1. Unit and property tests (Vitest, fast-check) SHALL cover the Model, including at least:
   1. Layout determinism: the same session, with nodes and edges shuffled, gives the identical layout.
   2. Every Corridor is an engine edge pair, and every engine edge between two Rooms is in one Corridor (no invented, no lost edge).
   3. The player can only move along a Corridor from the current Room; any random sequence of attempted moves leaves the Run valid (no teleport, no revisit, no move through a ward).
   4. Fog never reveals a Room that is not a Door, visited, current or one Corridor away.
   5. The engine's top path is always a winnable route: replaying its steps through the Model's move function wins, for the three houses and for generated graphs.
   6. Visible set rules: at most `MAX_ROOMS` rooms plus the top path, the top path fully included, no `internet` room, the hidden count equals the nodes left out.
   7. Score: player weight equals the sum of the engine's stored step weights; walking the top path scores exactly Par.
   8. Undo restores the exact previous state.
   9. After a fix: warded Corridors are exactly the engine's removed edges, none of them is passable, residual Corridors stay passable, Rooms keep their positions.
   10. The three houses: Doors equal the engine `entryPoints`, Pumpkins equal the engine `crownJewels` (within the Visible set).
   11. Keys: in the Asylum, entering `identity:aws_iam_role.fn` gives a skeleton key and crossing the `fn` role to `admin` role step (kind `pass-role`) gives the cursed key; entering a node with `iam:admin-equivalent` gives it too; a plain identity room alone does not; keys never change the allowed moves.
   12. Links: for any graph, `links` has one entry per unordered pair that has a corridor, each with both directions when both exist, and its directions equal the corridors exactly.
   14. Dungeon grid: every link has exactly one route; every route is a 4-connected path of free cells between a port of each room; no route cell lies inside a room; two routes share a cell only at a `bridge` cell, and a bridge cell is crossed straight at a right angle and never at a turn, a port or next to a port; every wall cell touches a floor cell and every floor cell is enclosed by wall or room; the same graph (shuffled) gives an identical tile map; each house has `tunnels === 0`; the tunnel count over a fixed set of dense generated graphs is compared with a stored bound, so a routing regression is noticed; a tunnel link is the only link allowed to have no route cells.
   13. After a fix: Corridors in `edges.added` are `new` and passable, Rooms without a hop distance in the Fix Result are `sealed` and not enterable, and every Room keeps its pre-fix position.
2. Mutation check: break each rule once (allow a move against direction, reveal two hops, reorder by `Math.random`, drop a removed edge) and confirm a test fails; revert.
3. A test SHALL check that the game and analyst code contain no `Math.random` or `Date.now` in the Model.
4. Playwright tests (against a production build with `NEXT_PUBLIC_E2E=1`) SHALL cover:
   1. Each house renders a Maze (the hook reports the room count, door count and pumpkin count equal to the engine's oracle computed in the test process).
   2. Keyboard play reaches the Asylum golden pumpkin and shows the win panel with the player weight and Par.
   3. Approving the Asylum fix shows wards on the removed corridors and reports no winnable route; "Watch the ghost" is disabled.
   4. "Lights on" keeps the selection, the tab and the Run, and the reverse.
   5. Reduced motion (`emulateMedia`) gives no animation (the hook reports `animations: false`) and the ghost replay steps on input.
   6. Phaser failure fallback shows the message and the analyst view.
   7. The hook is absent in a build without `NEXT_PUBLIC_E2E`.
   8. Console has no errors and no request leaves `localhost`.
   9. The first screen is the house picker with no scan done; the Phaser chunk is requested while the picker is shown, and choosing a house triggers no further request for Phaser or the tilesheet.
5. THE test hook `window.__hcTest.maze` SHALL exist only when `NEXT_PUBLIC_E2E === '1'`, SHALL be read-only (getters and a `move(direction)` / `chooseDoor(id)` that call the same Model actions as the keyboard are allowed; nothing that sets state directly), and SHALL report: rooms (id, x, y, revealed), corridors (from, to, state), player position, visited, keys, move log, score, par, win state, animations flag.
6. THE Playwright MCP server SHALL be used while building to look at the real game; the permanent record is the tests above.

### Requirement 16: Start screen and preloading

**User Story:** As a judge, I want to pick a house at once and see the maze open without waiting for a download, so that the first 30 seconds of the demo are smooth.

#### Acceptance Criteria

1. THE first screen SHALL be the house picker: the three houses (name, difficulty, one line each) and the upload control. No scan SHALL run and no maze SHALL be built before a house is chosen. This replaces the analyst view's rule that the page loads `manor` on first load (analyst-view Requirement 2.3).
2. WHILE the picker is shown, THE app SHALL preload the game code, Phaser and the tilesheet in the background, started in browser idle time (`requestIdleCallback`, or a short timeout when it is missing), with no user action. The preload SHALL NOT block the picker from rendering or being used, and SHALL NOT start when the user has asked to save data (`navigator.connection.saveData`).
3. WHEN the user chooses a house or uploads a file, THE app SHALL show the maze as soon as the engine scan and the layout are done. IF the preload has not finished, THE app SHALL show a short "Loading the maze" status for the remaining download and SHALL NOT start a second download.
4. IF the preload fails (offline, blocked), THEN THE app SHALL retry once when a house is chosen; if that fails it SHALL show the fallback of Requirement 10.6.
5. THE preload SHALL fetch the same chunks the maze view uses; a test SHALL check that choosing a house after the preload makes no further request for Phaser or the tilesheet.
6. THE analyst view and its tests SHALL be updated for the picker as the first screen: any house is one click away, and the analyst view shows the chosen house exactly as before.

### Requirement 15: Optional extras (*)

1. (*) Exorcist mode: the player places a limited budget of wards equal to the engine's `minimalFixSet.cost` and wins by sealing every path while keeping required access. THE Model SHALL ask the engine (re-scan of the patched model) whether paths remain and whether required access is intact, and SHALL NOT decide it.
2. (*) Leaderboard: local only, in memory, with no network; any persistence needs a separate decision.
3. (*) Sound effects: original or CC0, off by default, listed in `CREDITS.md`.
