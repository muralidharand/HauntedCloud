---
inclusion: fileMatch
fileMatchPattern: ["apps/web/src/game/**", "apps/web/src/analyst/**", "apps/web/src/components/**", "apps/web/src/app/**", "apps/web/tailwind.config.*"]
---

# Game and visual design

## Rule zero
Every spooky element must mean one real security concept. Decoration with no meaning is not allowed.

## Theme mapping (single source of truth: packages/theme/src/theme.ts, re-exported by apps/web/src/game/theme.ts)
| Halloween element | Security meaning |
| --- | --- |
| Haunted door | Entry point (internet-facing) |
| Ghost trail | Attack path |
| Golden pumpkin | Crown jewel |
| Red fog | Blast radius, spreading hop by hop |
| Skeleton key | Stolen credential / role |
| Cursed key (glows) | Privilege escalation to admin |
| Locked crypt door | Edge needing a credential or IAM condition |
| Cobweb corridor | Unused permission (safe to remove) |
| Possessed mirror | AI agent that can be prompt-injected |
| Zombie room | Workload with critical CVE |
| Coffin | Plain-text secret |
| Garlic ward | Applied fix |
| Jack-o'-lantern | Honeytoken / decoy trap |
| Invisible ghost | Path step that would not be logged |
| Bottleneck bridge | Choke point |
| Menace level | Risk score |

## Maze generation
- Rooms = graph nodes; corridors = attacker edges.
- Layout by hop distance from `internet`: outer ring = entry points, inner sanctum = crown jewels.
- Deterministic: same graph → same maze (seed from a hash of node IDs).
- Fog of war in Haunt mode: only rooms adjacent to the player are revealed.

## Modes
1. Haunt (play attacker) — MVP.
2. Exorcist (place limited wards to seal all paths) — stretch.
3. Reality (user's own upload) — uses the same views.

## Maze game values (maze-game spec; code constants live in `apps/web/src/game/model/constants.ts`, nowhere else)
The maze displays engine output and never computes security results. Plain terms in `game/model/`; Halloween names only in `packages/theme/src/theme.ts` (re-exported by `theme.ts`) and the render layer's labels read from it.
| Value | Rule |
| --- | --- |
| `MAX_ROOMS` | 40. The maze shows at most this many rooms, except that the nodes of the top listed attack path are always shown. |
| Visible set | Nodes of the listed attack paths, taken in listed order while the total stays at or under `MAX_ROOMS` (the first path is always taken whole), then 1-hop neighbours (in either direction) in `hopDistances` then id order until `MAX_ROOMS`. The `internet` node is not a room: it is the outside of the outer wall. Hidden rooms are counted on screen as "N rooms not shown". |
| Ring of a room | `hopDistances` value (entry points = 1). A node with no distance goes to the outermost extra ring. Crown jewels are drawn in the inner sanctum (centre) whatever their distance; the ring order is otherwise outer = low hop. |
| Seed | FNV-1a 32-bit hash over the sorted ids of the shown rooms, joined with `\n`. Used only for tie-breaking positions inside a ring. |
| Tile grid | The maze is a dungeon on an integer tile grid (no free coordinates). `TILE_SIZE` = 16 (source tile px; drawn at an integer scale), `ROOM_W` = 5 and `ROOM_H` = 3 tiles (every room is the same size, the label sits inside it as text), `MARGIN` = 2 empty tiles around the used area. Rings are concentric squares (not circles): ring k is the square outline at Chebyshev distance `h_k` from the centre. The layout starts as tight as the rules allow and grows only where it must: `h_0` = 0 when the sanctum has at most one room (it sits at the centre), else `SANCTUM_HALF` = 3 (raised until its rooms fit); `h_k = h_(k-1) + MIN_RING_GAP` with `MIN_RING_GAP` = 2. The rooms of a ring are spread evenly along its outline, ordered by where their neighbours in the outer rings sit; each ring starts a quarter turn further round than the one outside it (at the middle of a side), so linked rooms of neighbouring rings stand on different sides. A room that would be closer than `MIN_ROOM_GAP` = 2 free tiles to a room already placed slides along its outline (0, +1, -1, +2, -2, ...) to the nearest free spot; only when no spot exists does a ring grow by one tile (the outer ring of the first violating pair, repeated). After routing, every ring that holds an end of a link with no route grows by one tile and the maze is laid out again, at most 12 rounds, keeping the layout with fewer links without a route. Rooms and routes are laid out on a working grid, then the grid is cropped to the bounding box of all rooms and routes plus `MARGIN` on every side. Width and height are separate numbers; cropping only shifts coordinates, so the same graph still gives the same tile map. Size target: the Possessed Lab (14 rooms, 6 rings) fits in 45 x 45 tiles or less. |
| Ports | A room has 3 ports on each horizontal side (x offsets 0, 2, 4) and 2 on each vertical side (y offsets 0, 2). A port is the free cell just outside the side; a link uses at most one port per end, and a port serves one link. |
| Routing | One corridor route per link (unordered node pair): orthogonal, one cell wide, 4-connected, through free cells, rooms are obstacles. Cost = 1 per cell + 2 per turn + 6 per bridge cell; ties broken by (cost, insertion order, direction order N, E, S, W). Links are routed in order of (Manhattan distance between room centres, then ids). A search stops after `ROUTE_EXPANSION_CAP` = 6000 expanded states and the link becomes a tunnel (keeps layout time bounded). A route keeps a clear cell (no 4-adjacent cell of another route) except at bridge cells and next to the ports of its own two rooms. |
| Bridges | Where a route must cross an earlier route, it may cross at one cell, straight through, at a right angle, never at a turn, a port or a cell next to a port. The crossing cell is a `bridge` cell (the later route is drawn over the earlier one). Crossing anywhere else is forbidden. |
| Tunnels | If no route is found, the link falls back to a straight connection between the two rooms' centres, marked `tunnel`: drawn as a dashed overlay with the text "tunnel", no walls. A test counts tunnels: the three houses must have 0. |
| Walls | A cell that is not floor and is 8-adjacent to a floor, doorway or bridge cell is a wall cell. Doorways are the room-side cells where a route attaches. |
| Tilesheet | Floors, walls, doorways and bridges use a CC0 tilesheet (Kenney "Tiny Dungeon", 16 x 16, CC0, https://kenney.nl/assets/tiny-dungeon) listed in `apps/web/src/game/CREDITS.md`. Tiles never carry meaning alone: icons and text labels do. |
| Corridor | One per ordered node pair that has at least one engine edge, collapsing all kinds between the pair (same rule as attack path steps: primary edge = the engine's `PathStep` rule). The corridor carries the primary technique, kind, weight, confidence and evidence from the engine step or edge detail. |
| Corridor states | `open` (certain), `maybe` (conditional: flickering, dashed, labelled "maybe"), `warded` (removed by an approved fix: garlic ward icon, impassable), `residual` (still open after an approved fix and still on a listed path: labelled "residual"), `new` (exists only after the fix, an engine `adds-edge` result: passable, marked "new" with a plus icon). |
| Room states | `normal`, `sealed` (after an approved fix, no longer reachable from any door: still drawn, with a ward icon and the text "sealed"; no corridor into it can be entered). |
| Links | The Model keeps one one-way Corridor per ordered node pair. The Renderer draws one Link per unordered pair: when both directions exist it draws one line with an arrow at each end and both labels (technique, kind, state per direction). The Model exposes `links` as a pure projection of `corridors`; the state of each direction is the state of its corridor. |
| Keys | Entering an `identity` room gives a skeleton key (shown in the key ring). The cursed key is given when the player enters an `identity` room whose node has the finding `iam:admin-equivalent` (`IAM_ADMIN_EQUIVALENT`, exported by the engine), OR crosses a step whose collapsed edges include kind `pass-role` or `escalate`. Keys are display only; they never unlock or block a corridor (the engine already decided the edge exists). |
| Par and score | Player weight = sum of the stored weights of the primary edges of the steps taken, including the first `internet` step into the chosen door. Par = `totalWeight` of the top listed attack path (`attackPaths[0]`). Rating: at or under par = "perfect", up to par x 1.5 = "good", else "wandering". The three words and 1.5 are constants in `constants.ts`. |
| Red fog rings | Ring N of the fog = engine `blastRadius(start)` nodes with `hops` = N. Opacity by ring reuses `BLAST_OPACITY`. |
| Start screen | The first screen is the house picker (three houses, upload). While it is shown, the game code, Phaser and the tilesheet are preloaded in the background (idle time, no user action), so opening a maze does not wait for the download. No scan runs before a house is chosen. |
| Test hook | `window.__hcTest.maze` exists only when `NEXT_PUBLIC_E2E` is `1`; read-only. |
| `INVISIBLE_CORRIDOR_ALPHA` | 0.35. A corridor whose step has `logged === false` is drawn as an invisible ghost corridor: floor tiles at this alpha, a dashed outline and the text label `not logged` (read by screen readers). Logged and unknown corridors are drawn as usual. |
| `UNLOGGED_MARKER_ALPHA` | 0.45 (the player marker is the "ghost" in the theme; the constant has a plain name because the model uses no themed words). The marker alpha while the step that brought it to its room (or the replay step on screen) has `logged === false`; 1 elsewhere. No new animation; reduced motion changes nothing. The corridor's logged state is the engine step value (least-logged edge of the collapsed step). It never changes score, par, reveal or fog. |
| `LANTERN_BEAT_MS` | 1100 (lantern-traps). The replay pause when the replayed route reaches the holder's room and the lantern lights; equal to the existing replay step delay in `MazeHost.tsx` (`REPLAY_DELAY_MS`), so the lantern gets one ordinary beat. Reduced motion: the same pause, no animation. |
| Lantern sprites | Unlit `lantern-unlit`, lit `lantern-lit` (16 x 16 source tile, a prop drawn in the holder's room, never a room of its own). Reduced motion swaps the sprite and the text only. |
| Lantern glow | `LANTERN_GLOW_ALPHA` = 0.6 and `LANTERN_GLOW_RADIUS_TILES` = 2 for the lit state (a soft light under the sprite); 0 when unlit. Never animated under reduced motion. |
| Lantern HUD strings | Lit: `Attacker detected at step N` (N = `detectedAtStep`) and `Alarm at step N` (N = `firstAlertedStep`). Unlit: `Waiting`. Blind (`detectedAtStep` is `null`): `No log can see this lantern`. Read by screen readers. |
| Lantern states | `waiting`, `lit`, `blind`. The lantern is a prop: it never changes layout, par, score, reveal, fog or blast radius. |
Extra theme rows for the mapping table: flickering corridor = conditional edge; "N rooms not shown" = nodes outside the visible set; jack-o'-lantern = decoy (an approved decoy, placed in the holder's room).

## Visual style
- Dark mode default. Background near-black; primary accent purple (#A855F7 range) to match the Kiroween banner.
- Pixel font for headings only; readable sans-serif for all evidence text.
- Critical/fog = red; pumpkin = amber/gold; trail = purple glow.
- "Lights on" toggle switches to the plain analyst view (accessibility, no animation).

## Color tokens (single source of truth; used as Tailwind theme tokens in `apps/web/tailwind.config.*`)
Dark mode only for the analyst view spec. No component may hard-code a hex value; use the token.
| Token | Value | Use |
| --- | --- | --- |
| `background` | `#0B0A10` | Page background |
| `surface` | `#15131D` | Panels, top bar, summary strip |
| `surface-raised` | `#1E1B29` | Drawer, menus, hovered rows |
| `border` | `#2A2635` | Dividers and outlines |
| `text` | `#ECE9F3` | Body text |
| `text-muted` | `#9A94A8` | Secondary text; also the conditional (dashed) edge colour |
| `accent` | `#A855F7` | Purple accent, focus ring, selection |
| `accent-hover` | `#C084FC` | Accent hover |
| `critical` | `#EF4444` | Critical, and the entry point outline |
| `crown-jewel` | `#F59E0B` | Crown jewel (gold) |
| `blast` | `#F87171` | Blast radius highlight (underlay of reached nodes) |
| `choke-point` | `#FB923C` | Choke point edges (thicker line, 4 px) |

Blast radius highlight by hop: the underlay of a reached node uses `blast` with opacity 0.75 (hop 1), 0.5 (hop 2) and 0.3 (hop 3 or more); the hop number is also written in the node label (`name (hop N)`) and in the panel, so colour and opacity are never the only carrier. The three opacities are code constants in `apps/web/src/analyst/tokens.ts` (`BLAST_OPACITY`) and are checked by the tokens test.
Removed edges after an approved fix (remediation loop): the edge keeps its own colour, is drawn dashed at opacity 0.35 (`REMOVED_EDGE_OPACITY` in `apps/web/src/analyst/tokens.ts`, checked by the tokens test) and its detail panel says "removed" in text. No new colour token.
Detection coverage text (analyst view and maze): every path shows `Stealth <n>%`, its label (`Silent end to end`, `Visibility unknown`, `Partly visible`) and `First seen at step N of M` (N = the engine `firstLoggedStep`, M = the number of steps; when the engine has none: `Not seen in the logs we can confirm`, or `Never seen in the logs` when no step is unknown). The maze shows the same line for its top route in the HUD. Detection coverage (detection-coverage spec): an edge whose step is not logged is drawn DOTTED (line style `dotted`, 3 px, `UNLOGGED_EDGE_STYLE` in `apps/web/src/analyst/tokens.ts`) in the edge's own colour; logged and unknown edges keep their own style, so a conditional (dashed) edge stays distinguishable. No new colour token. The detail panel says `Logged`, `Not logged` or `Unknown` and names the log sources in text, and the legend lists the dotted style. A `May be alerted` badge is text only.
### Node type styles (analyst view; colour plus shape so colour is never the only carrier)
Tokens `node-<type>` in the same Tailwind theme. A crown jewel uses the `crown-jewel` fill instead of its type fill (its shape stays); an entry point gets a 3 px `critical` outline.
| Node type | Token | Fill | Cytoscape shape |
| --- | --- | --- | --- |
| `internet` | `node-internet` | `#E2E8F0` | `star` |
| `entry` | `node-entry` | `#22D3EE` | `diamond` |
| `compute` | `node-compute` | `#60A5FA` | `round-rectangle` |
| `identity` | `node-identity` | `#F472B6` | `ellipse` |
| `policy` | `node-policy` | `#94A3B8` | `tag` |
| `data` | `node-data` | `#4ADE80` | `barrel` |
| `secret` | `node-secret` | `#C4B5FD` | `round-hexagon` |
| `ai` | `node-ai` | `#5EEAD4` | `round-pentagon` |
| `logging` | `node-logging` | `#A8A29E` | `rhomboid` |

Decoy node style (lantern-traps; a separate table so the table above keeps its nine types). A node with `decoy: true` uses this token instead of its type fill, keeps its type's text, and carries the text label `decoy` in its name line, so colour and shape are never the only carrier. It is never a crown jewel and has no entry outline.
| Node | Token | Fill | Cytoscape shape |
| --- | --- | --- | --- |
| decoy (`decoy: true`) | `node-decoy` | `#FDBA74` | `round-octagon` |

Conditional edge = dashed line in `text-muted`. Contrast of every text and control colour on its background must meet WCAG 2.2 AA (checked by a test over this table).

## Accessibility
- Never rely on color alone: icons + labels on every room.
- Keyboard play: arrows/WASD to move, Enter to inspect, F for fix.
- Respect `prefers-reduced-motion`.
- Sound off by default; toggle in settings.
