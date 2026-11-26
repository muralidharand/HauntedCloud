---
inclusion: fileMatch
fileMatchPattern: ["apps/web/src/game/**", "apps/web/src/analyst/**", "apps/web/src/components/**", "apps/web/src/app/**", "apps/web/tailwind.config.*"]
---

# Game and visual design

## Rule zero
Every spooky element must mean one real security concept. Decoration with no meaning is not allowed.
One exception, decided for the game-feel spec: the ambient layer (torches on the walls above rooms the player has seen, slow drifting fog, a soft vignette) is atmosphere. It carries no fact, keeps every room and corridor label at WCAG AA contrast (checked by a test at the darkest point of the vignette), never changes a colour that carries meaning, and the game says nothing different without it. Nothing else may use this exception.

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
2. Exorcist (place limited wards to seal all paths) — stretch, not built (maze-game optional task 18.1).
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
| Test hook | `window.__hcMaze` exists only when `NEXT_PUBLIC_E2E` is `1`; read-only. |
| `INVISIBLE_CORRIDOR_ALPHA` | 0.35. A corridor whose step has `logged === false` is drawn as an invisible ghost corridor: floor tiles at this alpha, a dashed outline and the text label `not logged` (read by screen readers). Logged and unknown corridors are drawn as usual. |
| `UNLOGGED_MARKER_ALPHA` | 0.45 (the player marker is the "ghost" in the theme; the constant has a plain name because the model uses no themed words). The marker alpha while the step that brought it to its room (or the replay step on screen) has `logged === false`; 1 elsewhere. No new animation; reduced motion changes nothing. The corridor's logged state is the engine step value (least-logged edge of the collapsed step). It never changes score, par, reveal or fog. |
| `LANTERN_BEAT_MS` | 1100 (lantern-traps). The replay pause when the replayed route reaches the holder's room and the lantern lights; equal to the existing replay step delay in `MazeHost.tsx` (`REPLAY_DELAY_MS`), so the lantern gets one ordinary beat. Reduced motion: the same pause, no animation. |
| Lantern sprites | Unlit `lantern-unlit`, lit `lantern-lit` (16 x 16 source tile, a prop drawn in the holder's room, never a room of its own). Reduced motion swaps the sprite and the text only. |
| Lantern glow | `LANTERN_GLOW_ALPHA` = 0.6 and `LANTERN_GLOW_RADIUS_TILES` = 2 for the lit state (a soft light under the sprite); 0 when unlit. Never animated under reduced motion. |
| Lantern HUD strings | Lit: `Attacker detected at step N` (N = `detectedAtStep`) and `Alarm at step N` (N = `firstAlertedStep`). Unlit: `Waiting`. Blind (`detectedAtStep` is `null`): `No log can see this lantern`. Read by screen readers. |
| Lantern states | `waiting`, `lit`, `blind`. The lantern is a prop: it never changes layout, par, score, reveal, fog or blast radius. |
Extra theme rows for the mapping table: flickering corridor = conditional edge; "N rooms not shown" = nodes outside the visible set; jack-o'-lantern = decoy (an approved decoy, placed in the holder's room).

## Plain meanings, intro and first-run wording (game-feel spec)
Rule zero still holds: the Halloween name stays, and each name gets its plain meaning beside it. Wording is text; the Model decides every number. Tips are shown on hover, on keyboard focus and by tap; each has a meaning and an "In the cloud" line (at most 200 characters in all). Strings written in quotes elsewhere in this file (stealth line, lantern HUD strings, `not logged`, `N rooms not shown`) stay exact; tips only add to them.

Intro (three cards, first run per browser, reopened by "How to play"; the dialog also has a "Replay tutorial" button that resets the intro and the coach marks):
| Card | Text |
| --- | --- |
| 1 | You are the attacker. |
| 2 | Start at a haunted door: something open to the internet. |
| 3 | Reach a golden pumpkin: sensitive data. Then switch sides and seal the route. |

Coach marks (first Manor run, in order; one sentence each):
| Mark | Points at | Text |
| --- | --- | --- |
| 1 | the haunted door | This is a haunted door: a service anyone on the internet can reach, like a public load balancer. |
| 2 | the key ring (shown when the first skeleton key is picked up) | A skeleton key is a stolen credential: the API token or role your app runs with. |
| 3 | the golden pumpkin | The golden pumpkin is the data an attacker wants, like a customer database or a secret. |
| 4 | the "Now seal it" button (shown on the win card) | You got in. Now switch sides: this button opens the cheapest fix that closes your route. |
Marks 2 to 4 wait for their element. Other houses have no coach marks.

Win to fix: the win card says "You reached the data." and has a primary button "Now seal it". It opens the Fix tab with the cheapest choke point of the top route selected: among the top path's steps that are choke points and close the top path, the lowest `fixCost`, then the most `closes`, then `from>to>kind` in code-unit order. When none exists the button is not shown and the card says "No single fix closes this route; open the Fix tab to see the options." After a fix is approved the goal line says "Route sealed."

Goal line (one line in the HUD, from Model state): choosing = "Choose a haunted door: something open to the internet." ; playing = "Reach a golden pumpkin." ; won = "You reached the data. Now switch sides and seal the route." ; after a fix = "Route sealed." followed by the before and after numbers.

Count labels use one plural rule (`plural(n, one, other)`): "1 bridge" / "2 bridges", "1 room not shown" / "N rooms not shown", "closes 1 of 1 path" / "closes 2 of 3 paths". The maze builds its closes label from the engine's `closes` and `of` numbers, not from the engine's `label` string.

Plain meanings (the "Name" is what the screen says; the tip is the meaning, then "In the cloud"; `(none)` means the item is only part of the game and has no cloud meaning; meaning and cloud together are at most 200 characters):
| Item | Name on screen | Meaning | In the cloud |
| --- | --- | --- | --- |
| Weight and par | Weight N · par M | Effort your route took. Par is the cheapest route; at or under par is perfect. | Lower means easier for an attacker: fewer, simpler steps. |
| Menace level | Menace level N | Risk score (0 to 100) of the top route. | How likely and damaging the best attack route is. |
| Stealth | Stealth N% | Share of the route's steps that no log would record. | A step with no CloudTrail or flow log leaves no trace. |
| Visibility labels | Silent end to end / Visibility unknown / Partly visible | Silent: no step is logged. Unknown: the plan does not say. Partly: some steps are logged. | Whether your CloudTrail and flow logs would show this attack. |
| First seen | First seen at step N of M | The first step a log would record. | The earliest moment a defender could notice. |
| Skeleton key | Keys | A stolen credential picked up on the route. | A role or token your app runs with; whoever steals it acts as your app. |
| Cursed key | Cursed key | The route turned a normal credential into admin. | Privilege escalation: a permission like iam:PassRole lets a role grant itself more. |
| Bridge | N bridge(s) | A corridor where one fix closes several routes (a choke point). | The one permission or network rule many attack routes share. |
| Rooms not shown | N rooms not shown | Parts of the cloud outside the maze; the plain view shows all. | Resources that are not on the shown routes. |
| Haunted door | Haunted door | An entry point. | A service reachable from the internet, like a public load balancer. |
| Golden pumpkin | Golden pumpkin | A crown jewel. | Data worth stealing, like a customer bucket or a database password. |
| Ghost trail | Ghost trail | An attack path. | A chain of steps from the internet to the data. |
| Red fog | Red fog | Blast radius: everything reachable from here, hop by hop. | What an attacker can touch after taking over this one resource. |
| Corridor states | maybe / residual / new | Maybe: only if a condition holds. Residual: still open after a fix. New: made by the fix. | An IAM condition we cannot evaluate; a fix that left a path open; a fix that added access. |
| Garlic ward | Garlic ward | A fix closed this corridor. | The permission or rule was removed or narrowed in Terraform. |
| Not logged | not logged | No log would record this step. | The action leaves no CloudTrail or flow log entry. |
| Jack-o'-lantern | Jack-o'-lantern | A decoy trap that records and alerts when touched. | A fake secret or bucket nobody should read; any read is an alarm. |
| Room type compute | compute | A server or function. | An EC2 instance, a container or a Lambda function. |
| Room type identity | identity | An IAM role or user. | The credentials a workload runs with, like the API token your app uses. |
| Room type data | data | A bucket or database. | An S3 bucket, an RDS database or a DynamoDB table. |
| Room type secret | secret | A stored password or key. | A Secrets Manager secret or an SSM SecureString. |
| Room type entry | entry | A public endpoint. | A load balancer, an API gateway or a function URL. |
| Room type policy | policy | A permission document. | An IAM policy that says who may do what. |
| Room type ai | ai | An AI agent. | A Bedrock agent or chatbot that a prompt could trick. |
| Room type logging | logging | A log or a detector. | A CloudTrail trail, a flow log or a GuardDuty detector. |
| Minimap | Map | Where you are in the whole maze. | The full cloud, zoomed out. |
| Restart | Restart | Start the run again from the doors. | (none) |
| Back | Back | Undo your last move. | (none) |
| Watch the ghost | Watch the ghost | Replays the engine's top attack path, step by step. | The route a real attacker would take from the internet to the data. |
| Replay controls | Next step / Stop | Move the replay on one step, or end it. | (none) |
| Lights on | Lights on | Switch to the plain graph view. | (none) |
| Reduce motion | Reduce motion | Turns off shaking, flashing and movement effects. | (none) |
| How to play | How to play | Shows the three intro cards and a glossary of these tips. | (none) |
| Sound | Sound | Footstep, key, ward and alarm sounds. Off until you turn it on. | (none) |
## Game feel values (game-feel spec; code constants live in `apps/web/src/game/render/motion.ts`, nowhere else)
Motion shows Model state; it never decides it. Every duration, easing, distance and count of the renderer and the UI is in this table. Reduced motion (the OS setting or the in-game toggle) means: no shake, flash, particles or tweens; changes appear at once or with a fade of `REDUCED_FADE_MS`; no ambient effects; no pulsing. A key press, click or Model action during a tween finishes that tween at once and runs. At most `MAX_FLASHES_PER_SECOND` luminance flashes in any second, enforced by one gate. At most `PARTICLE_CAP` live particles in total. Ambient effects and timers pause when the tab is hidden.
| Value | Rule |
| --- | --- |
| Easings | Closed list: `linear`, `quad-out`, `cubic-out`, `back-out`, `sine-in-out`. Each maps to a Phaser ease name and a CSS `cubic-bezier`. |
| `MOVE_TWEEN_MS` | 300 for a whole corridor (tile route walked in order), `MOVE_EASE` = `cubic-out`. |
| `CAMERA_FOLLOW_MS` | 250, `sine-in-out`. The camera eases to the marker's room; never past the board. |
| `PUFF_MS`, `PUFF_PARTICLES` | 350 ms, 8 particles (dust on arrival). |
| `SHAKE_MS`, `SHAKE_PX` | 160 ms, 3 px (marker, blocked move). |
| `WARD_GLOW_MS` | 400 (a warded corridor glows when bumped). |
| `FOG_FADE_MS` | 350 (revealed rooms fade in; "?" fades out). |
| `REACHABLE_PULSE_MS`, `REACHABLE_PULSE_ALPHA` | 1600 ms, `sine-in-out`; the outline pulses between alpha 0.75 and 1 (rooms the player can move to now). |
| `KEY_POP_MS`, `KEY_FLY_MS`, `RING_BUMP_MS` | 200, 450 (`cubic-out`), 200 (`back-out`). |
| `FLASH_MS`, `FLASH_ALPHA` | 180 ms, 0.35 (cursed key flash, `accent`). |
| `SCREEN_SHAKE_MS`, `SCREEN_SHAKE_PX` | 200 ms, 2 px (cursed key). |
| `TOAST_MS`, `TOAST_IN_MS`, `TOAST_OUT_MS`, `TOAST_MAX` | 4000, 200, 200, 3. A toast stays `TOAST_MS` (key presses do not end it), closes earlier on a click, and is announced by a polite live region. |
| `WIN_BOUNCE_MS` | 500 (`back-out`). |
| `CONFETTI_PARTICLES`, `CONFETTI_MS` | 40 particles, 1200 ms. |
| `CARD_SLIDE_MS`, `COUNT_UP_MS`, `STAMP_MS` | 300, 600 (`quad-out`), 250 (`back-out`). |
| `BAR_TWEEN_MS`, `PULSE_MS` | 400, 1200 (`sine-in-out`). The menace bar pulses while the engine calls the top attack path critical (pathSeverity: every step certain); it is read from the engine, never a number here. |
| `BOB_PX`, `BOB_MS`, `TRAIL_PARTICLES` | 2 px, 900 ms (`sine-in-out`), 24 particles (the replay ghost, `accent` trail). |
| `FOG_RING_MS`, `POP_MS` | 300 per red fog ring, 200 for a hop label (`back-out`). Opacity per ring is `BLAST_OPACITY`. |
| `WARD_DROP_MS`, `DISSOLVE_MS` | 350 (`back-out`), 500 (a fix is approved; reset plays the reverse). |
| `FLICKER_MS`, `IGNITE_MS`, `ALARM_PULSE_MS` | 650 (unlit lantern flame), 300, 400 (at most 2 pulses). Replaces the literals 650 and 600 now in the lantern code. |
| `HOVER_MS`, `PRESS_MS`, `PANEL_MS` | 120, 80, 180 (buttons, panels, tabs). |
| `REDUCED_FADE_MS` | 120 (the longest change under reduced motion). |
| `MAX_FLASHES_PER_SECOND` | 3 (every flash, pulse and burst passes one gate). |
| `PARTICLE_CAP` | 90 live particles in total (dust 16, ghost trail 24, confetti 40, ambient fog 10). |
| `TORCH_FLICKER_MS`, `TORCH_MAX` | 420 (`sine-in-out`, each torch starts at its own point of the cycle), 12 torches at most: one on the wall above each room the player has seen, in room id order. Under reduced motion the torches are drawn steady. |
| `AMBIENT_FOG_PARTICLES`, `AMBIENT_FOG_MS`, `AMBIENT_FOG_ALPHA` | 10 live particles, each drifting for 9000 ms at 3 to 8 px per second, at most 0.1 opacity, drawn under the room and corridor labels. Off under reduced motion; paused while the tab is hidden. |
| Sounds | At most four CC0 effects (Kenney, listed in `CREDITS.md`), in `public/game/sfx/`: `footstep` (a move), `key` (a skeleton or cursed key), `ward` (a fix seals a corridor, or a move bumps into a ward), `alarm` (a decoy alarm in "Watch the ghost"). Off by default; the HUD button "Sound" turns them on and the choice is remembered (`hauntedcloud:sound:v1`). No file is downloaded and nothing plays before the player turns sound on (a click, so the browser allows it). A sound never carries a fact alone: every sound has a text or picture on screen. |
| `SOUND_VOLUME` | 0.4 (every effect plays at this volume). |
| `VIGNETTE_ALPHA` | 0.45 (0.55 broke AA contrast for labels in the corners; 0.45 keeps 5.2:1): the corners of the maze view darken to the `background` token at this opacity (clear in the middle 60 percent). Static (no motion), so it stays under reduced motion. |
| `PERF_MEDIAN_MS`, `PERF_P95_MS` | 20, 33. Used only by the local `npm run perf` script, which fails above them. CI reports both numbers and never fails on them. |
| Storage keys | `hauntedcloud:intro-seen:v1`, `hauntedcloud:coach-seen:v1`, `hauntedcloud:reduce-motion:v1`, `hauntedcloud:sound:v1` (optional). Every access is in try/catch; the game works without storage. |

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
