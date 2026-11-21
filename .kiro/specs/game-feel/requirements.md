# Requirements Document

## Introduction
The `game-feel` feature makes the maze (`apps/web/src/game/`) feel alive and easy to understand for a first-time player in their first two minutes. It is renderer and UI work only. The game model, the engine results and the game rules do not change. Animations show state changes; they never decide them.

Source of the work: a developer playtest (a developer who is not a DevOps expert) in Chrome/Edge, plus `docs/PLAYTEST_NOTES.md`. That file currently holds only an empty table template (no rows), so it adds no findings today. Any row filled in before the design stop is added to Requirement 6 or 7 by a one-line change.

Findings from the playtest:
1. WASD and arrow keys do nothing in real play; only the mouse works (blocker).
2. Nothing says the player is the attacker or what the goal is.
3. "Weight · par", "Menace level", "Stealth 67% · Visibility unknown" and "3 rooms not shown" are unexplained.
4. Long room names are cut off; the small "compute / identity / data" type labels are hard to read.
5. Labels overlap ("not logged" with "bridge: closes 1 of 1 paths"); "1 bridges" is the wrong plural.
6. The game feels static: no animation or feedback on move, key pickup, win or fix.

Priorities, in task order: P0 keyboard, P1 understanding, P2 core animations, P3 optional (marked `*`).

Scope: `apps/web/src/game/render/`, `apps/web/src/game/ui/`, a small UI-only settings and tooltip layer, `.kiro/steering/game-design.md` (wording and motion tokens, written first), `apps/web/src/game/CREDITS.md`, Playwright and Vitest tests, a short GIF per review stop.

Non-goals: any change to `apps/web/src/game/model/` rules, to `packages/engine`, to layout, routing, scoring, par, fog, keys, corridor states or the "Maze game values" table (except adding new rows for the new tokens); new game modes; Bedrock narration; server code; real audio assets that are not CC0 or original.

Constraints: `game-design.md` (Rule zero: every spooky element means one real security concept; tokens are the single source), `structure.md` (Halloween names only in the UI layer, read from `theme.ts`), `tech.md` (Phaser 3, Tailwind, offline-first), `safety.md`, the maze-game spec (Model never imports Phaser, React or the DOM), the lantern-traps and detection-coverage steering (their strings stay exact).

## Glossary
- **Player**: the person at the keyboard. **Marker**: the player's piece in the maze (the "ghost" in the theme).
- **Maze host**: the focusable element that contains the Phaser canvas (`data-testid="maze-canvas"`).
- **HUD**: the DOM controls and readouts around the maze (Restart, Lights on, Fix, key ring, weight and par, menace level, stealth line, rooms-not-shown count, bridge count).
- **Tween**: a time-based animation of a renderer property.
- **Motion token**: a named duration (ms), easing, distance or count in `game-design.md`, mirrored once in code in `apps/web/src/game/render/motion.ts`.
- **Reduced motion**: true when `prefers-reduced-motion: reduce` matches OR the in-game "Reduce motion" toggle is on.
- **Intro**: the first-run cards. **Coach marks**: the pointers shown on the first Manor run.
- **Tip**: a plain-language tooltip with a one-line meaning and a "In the cloud" line.
- **Reachable room**: a room the Model says the player can move to now (an exit of the current room whose corridor is passable).
- **Model state**: everything the Model holds (run, path, keys, score, fog, corridor and room states, win state).

## Requirements

### Requirement 1: Renderer-only work (guard)
**User Story:** As a maintainer, I want proof that the feel work changed nothing about the game, so that the engine and game rules stay trustworthy.
#### Acceptance Criteria
1. THE feature SHALL NOT edit any file under `packages/engine/src/` or `apps/web/src/game/model/`, except adding exported constants to `constants.ts` only if a new token must be read by the Model (none is expected; motion tokens live in `render/motion.ts`).
2. Animations SHALL read Model state and SHALL NOT write it. A tween SHALL never set a position, key, score, fog or corridor state that the Model has not already set; on tween end, completion or cancel, the drawn state SHALL equal the Model state.
3. A Vitest model test SHALL run a fixed script of actions (choose door, moves, a blocked move, key pickups, a win, a fix approve and reset, on each house) through the Model once with the renderer's motion layer imported and once without it, and SHALL assert deep-equal Model state after every action, and equal `window.__hcTest.maze` output.
4. A test SHALL fail when any file under `model/` imports from `render/`, `ui/`, `motion.ts`, Phaser or React, and when `git diff` against the parent of the feature's first commit touches `packages/engine/src/` or `model/` rules (a path check in the test, listing allowed files).
5. The three haunted houses' answer keys and snapshots SHALL be unchanged and their tests SHALL pass untouched.

### Requirement 2 (P0): Keyboard play works after real mouse use
**User Story:** As a player, I want WASD and the arrow keys to move me, even after I clicked Restart or a room, so that I can play without touching the mouse.
#### Acceptance Criteria
1. The task SHALL begin by reproducing the failure in a real browser with the Playwright MCP server using real mouse clicks (click house, click Restart, click Enter through, then press S, and arrow keys), recording the observed active element after each click and whether the key reached the Maze host. The cause found SHALL be written in the design, not assumed. Candidate causes to test (not conclusions): focus left on a HUD button or the canvas after a click, Phaser pointer handling stealing or preventing focus, the key handler attached only to the host element, a keyboard plugin in Phaser consuming the keys.
2. THE Maze host SHALL be focusable (`tabIndex=0`), take focus when the maze first appears, and show a visible focus ring (accent colour, at least 2 px, meeting WCAG 2.2 AA non-text contrast on the page background) whenever it has focus.
3. AFTER every click on a HUD button (Restart, Enter through, Lights on, How to play, mute and reduce-motion toggles, tabs that do not need typing) and AFTER every click on a room or corridor in the maze, THE app SHALL return focus to the Maze host, except when the control opened a dialog (the dialog traps focus and returns it to the Maze host on close) or the clicked control is a text input.
4. THE app SHALL handle the movement keys (arrows, WASD, Enter, F, L and any existing binding) from a listener that works whenever focus is anywhere in the document and is NOT in a text input, textarea, select, contenteditable element or an open dialog, and SHALL ignore events with ctrl, meta or alt held and events already handled (`defaultPrevented`). It SHALL call `preventDefault` for handled keys so the page does not scroll. Exception: WHEN focus is on a button, link or tab, Enter and Space keep their normal click behaviour (the movement keys still work); the click returns focus to the Maze host (criterion 3).
5. Key handling SHALL NOT depend on Phaser's keyboard plugin. Input SHALL go from the DOM event straight to the same Model action the mouse uses.
6. A Playwright test SHALL run the real flow: open the app, choose a house with a mouse click, click Restart, click Enter through, then press `s` (and arrows) and assert the player moved (read from `window.__hcTest.maze`), and repeat after clicking a room, a tab and the Lights on toggle and back. It SHALL fail on the current code.
7. THE task note (and `docs/KIRO_USAGE.md` or the design) SHALL explain why the existing keyboard test passed: it calls `page.getByTestId('maze-canvas').focus()` and then presses keys, which puts focus on the host directly, so it never exercises focus loss after real clicks. (To be confirmed against the reproduction in criterion 1.)
8. The existing keyboard tests SHALL stay, and the old pattern of programmatic `.focus()` SHALL NOT be used in any new test of the maze.

### Requirement 3 (P1): First-run intro
**User Story:** As a first-time player, I want to be told in three short cards who I am and what to do, so that I understand the game before I move.
#### Acceptance Criteria
1. WHEN the player opens a maze for the first time in this browser, THE app SHALL show the Intro: three cards, in order: "You are the attacker." / "Start at a haunted door: something open to the internet." / "Reach a golden pumpkin: sensitive data. Then switch sides and seal the route." Each card SHALL have Next (last card: Start), Back (not on the first), and Skip. The wording is in `game-design.md` ("Plain meanings, intro and first-run wording"), which is the single source; the UI reads it from `apps/web/src/game/ui/copy.ts`.
2. Keyboard SHALL work in the Intro: Enter/Right = next, Left = back, Escape = skip; the dialog has `role="dialog"`, an accessible name, traps focus, and returns focus to the Maze host on close (Requirement 2.3).
3. Finishing or skipping SHALL be remembered per browser in `localStorage` (one key, `hauntedcloud:intro-seen:v1`). Every access SHALL be in try/catch. IF storage is unavailable or throws, THEN the app SHALL work: the Intro is shown once per page load and nothing breaks.
4. A "How to play" button in the HUD SHALL reopen the Intro at any time, from any state, without changing the run. THE How to play dialog SHALL contain a "Replay tutorial" button that clears the Intro and coach-mark storage keys and restarts the Intro from card 1 (and, on Manor, the coach marks on the next run). "Replay tutorial" SHALL NOT be a control of the main HUD, and SHALL NOT change the run or the Model.
5. The Intro SHALL NOT start the run, SHALL NOT change Model state, and SHALL NOT block the house picker.
6. Cards SHALL use the text tokens and meet contrast; they SHALL have no auto-advance.

### Requirement 4 (P1): Coach marks on the first Manor run
**User Story:** As a first-time player, I want pointers at the door, the key and the pumpkin, so that I know what I am looking at in cloud terms.
#### Acceptance Criteria
1. WHEN the player chooses `manor` and has not completed the coach marks in this browser, THE UI SHALL show four marks in order, each pointing at a real element and carrying one plain sentence (text in `game-design.md`): the haunted door (an entry point: something reachable from the internet), the skeleton key (a stolen credential: the API token or role your app runs with), the golden pumpkin (a crown jewel: the data an attacker wants), and last the "Now seal it" button on the win card (Requirement 7.4). The coach marks end with that step; completing or skipping it stores completion.
2. Each mark SHALL show when its element exists and the previous mark is dismissed, and SHALL advance by Next, by Escape-dismiss, or when the player does the thing (enters the door, gets a key). Skip SHALL end all marks. They SHALL NOT block movement keys or clicks.
3. Completion SHALL be remembered in `localStorage` (try/catch, as Requirement 3.3). Other houses show no coach marks.
4. Marks SHALL point only at elements the Model reports (door, key ring, pumpkin room); they SHALL NOT reveal fogged rooms: the pumpkin mark waits until the pumpkin is revealed, or points at the pumpkin's side of the board without naming a fogged room.
5. Text SHALL be one sentence each, in the HUD tip voice (Requirement 5).

### Requirement 5 (P1): Plain-language tips and wording (steering first)
**User Story:** As a developer who is not a DevOps expert, I want every HUD item and legend element to explain itself, so that I never have to guess what a number or icon means.
#### Acceptance Criteria
1. THE wording and the motion tokens are written in `.kiro/steering/game-design.md` BEFORE any code (done in the design step: the sections "Plain meanings, intro and first-run wording" and "Game feel values"); the code reads them from `ui/copy.ts` and `render/motion.ts`, and a test keeps both in sync with the steering tables. The Halloween theme stays; each name gets its plain meaning beside it (Rule zero).
2. THE table SHALL cover at least: weight and par, menace level, stealth, each visibility label (`Silent end to end`, `Visibility unknown`, `Partly visible`) and `First seen at step N of M`, skeleton key, cursed key, key ring, bridge and "bridges", "N rooms not shown", haunted door, golden pumpkin, ghost trail, red fog and hop, locked/warded/residual/new corridor states, `maybe`, `not logged`, the lantern states, each room type label (compute, identity, data, secret, entry, policy, ai, logging), the minimap, and every HUD button. Developer terms: for example "role = the API token your app runs with", "entry point = a service reachable from the internet", "crown jewel = data worth stealing".
3. EVERY HUD item and legend element SHALL have a Tip, shown on hover and by tap, and on keyboard focus for interactive items (buttons, tabs), closable with Escape, hoverable, not covering its anchor, with the text also available to screen readers (`aria-describedby`). Non-interactive readouts are not made Tab stops; keyboard users reach every Tip text in a glossary list inside the How to play dialog. A Tip SHALL never be the only place a required fact appears (it explains; labels still say the fact).
4. Existing exact strings (stealth line, lantern HUD strings, `not logged`, `N rooms not shown`) SHALL stay as they are; Tips add meaning, they do not replace them.
5. Plurals SHALL be correct everywhere a count is shown ("1 bridge", "2 bridges", "1 room not shown", "all rooms are shown", "1 path", "1 key"), through one `plural(n, one, other)` helper with a test over every count label in the UI.
6. A test SHALL check that every HUD item and legend element id in a list kept by the UI has a Tip with both a meaning and an "In the cloud" line, and that no Tip text is empty or longer than 200 characters.
7. Tip text SHALL use plain words, no unexplained acronyms, no claim the attacker "would be stopped", and SHALL stay consistent with `detection-coverage.md` and `decoys.md` wording.

### Requirement 6 (P1): Readable rooms, labels and affordances
**User Story:** As a player, I want to read every room name and know where I can go, so that I can choose a route without guessing.
#### Acceptance Criteria
1. WHEN a room name does not fit in its room, THE renderer SHALL show the full name in a Tip on hover of that room (and on the keyboard-focused entry point while choosing; while playing the HUD position line shows the current room's full name, wrapped, and the Exits and Rooms panels list every full name), and a truncated name SHALL end with an ellipsis. No name SHALL be cut without an ellipsis and a Tip. The room list and the Maze host's accessible text already carry full names; a test SHALL check the full name is reachable for every room of each house.
2. Room type labels ("compute", "identity", "data", ...) SHALL meet WCAG 2.2 AA contrast (4.5:1 for text at its size) against their backing, SHALL be at least 11 px on screen at the default zoom, and SHALL use a backing plate if the tile art lowers contrast. A test SHALL compute contrast for every type label colour and backing.
3. Labels SHALL NOT overlap. Where a corridor carries several labels (technique, `maybe`, `not logged`, `residual`, `new`, bridge/choke-point text, hop number, direction labels of a link), THE renderer SHALL stack or offset them by a deterministic rule (priority order, fixed vertical stack from the corridor midpoint, then nudge along the route), and SHALL hide the lowest priority label behind a "+N" chip with a Tip listing them when the space runs out. A test SHALL assert that no two label bounding boxes intersect on each house, in the default state and with the fix, fog and replay overlays on, using the renderer's label layout function (pure and unit-testable).
4. Rooms the player can move to now SHALL pulse gently (alpha or outline, slow, low contrast change, token-driven). WHEN the pointer hovers a reachable room THE cursor SHALL be a pointer and its corridor SHALL be highlighted. Non-reachable rooms SHALL show the default cursor and no highlight. Under Reduced motion the pulse is replaced by a static outline.
5. Correct plurals (Requirement 5.5) SHALL include "1 bridge" in the corridor label (the maze builds "closes 1 of 1 path" / "closes 2 of 3 paths" from the engine's `closes` and `of` numbers; the engine's own `label` string is not changed, and the analyst view keeps using it).
6. THE HUD SHALL not truncate the stealth, par or menace readouts at 1280 x 720 or 1024 x 768 (wrap instead).

### Requirement 7 (P1): Know what to do (goal line and HUD naming)
**User Story:** As a first-time player, I want a plain goal line and plain names on the HUD, so that I know what to do next at any moment.
#### Acceptance Criteria
1. THE HUD SHALL show one goal line at all times that follows Model state: before a door is chosen ("Choose a haunted door: something open to the internet."), while playing ("Reach a golden pumpkin."), after a win ("You reached the data. Now fix the route."), after a fix ("Route sealed.", with before and after numbers). The line is text only, read from the Model state, and never decides it.
2. THE HUD SHALL show, in text, the current controls hint (arrows or WASD to move, Enter to inspect, F to fix, L for lights) in a Tip, and the Intro explains the same.
3. Each HUD readout keeps its exact existing string and gains a Tip (Requirement 5). New plain subtitles MAY be added beside them, proposed in the steering table first.
4. Win to fix: WHEN the run is won, THE win card SHALL say "You reached the data." and show a primary button "Now seal it". Activating it SHALL open the Fix tab (the analyst view's existing `fix-start` action with a `choke` selection, the same path the F key uses) with the cheapest choke point of the top route selected. "Cheapest" is chosen by a pure UI function over engine data only: among the steps of `maze.topPath` that are choke points whose `closesPaths` contains the top path's id, lowest `fixCost`, then highest `closes`, then `from>to>kind` in code-unit order. It SHALL NOT compute any security result. WHEN no such step exists, THE button SHALL NOT be shown and the card SHALL say "No single fix closes this route; open the Fix tab to see the options." Focus SHALL move to the Fix tab heading; Escape or the Back control returns to the maze with focus on the Maze host.
5. A unit test SHALL cover the choice function (ties, no choke point, top path with several steps) and a Playwright test SHALL win Manor with the keyboard, press "Now seal it", and assert the Fix tab shows that choke point selected.

### Requirement 8 (P2): Movement, camera, blocked moves, fog
**User Story:** As a player, I want to see myself walk, bump into walls and uncover rooms, so that I feel the maze respond.
#### Acceptance Criteria
1. WHEN the Model moves the player, THE marker SHALL walk along the corridor's tile route (the Model's route cells, in order) with a tween of `MOVE_TWEEN_MS` for the whole corridor, `MOVE_EASE`, not a straight jump through walls. A one-step diagonal SHALL NOT be drawn. The camera SHALL follow the marker smoothly (`CAMERA_FOLLOW_MS`), and SHALL not leave the board bounds.
2. On arrival, a small dust puff SHALL play at the marker (cap `PUFF_PARTICLES`, lifetime `PUFF_MS`).
3. WHEN a move is blocked (no exit on that side, sealed corridor, or a warded corridor), THE marker SHALL shake `SHAKE_PX` px for `SHAKE_MS` with a short thud cue (visual; the sound is P3), and a warded corridor's ward SHALL glow for `WARD_GLOW_MS`. The existing note "No way out on that side." SHALL still be written. No Model state changes.
4. WHEN rooms are revealed, THEY SHALL fade in over `FOG_FADE_MS`; the "?" markers SHALL fade out over the same time. Revealed state is the Model's `revealed` flag; the fade never delays what the Model reveals.
5. Under Reduced motion, the marker SHALL appear at the destination at once (a short alpha fade at most), the camera SHALL jump, there SHALL be no shake, no puff, and a blocked move SHALL show the existing note plus a static ward outline.

### Requirement 9 (P2): Keys, win, menace, replay, fog and fix feedback
**User Story:** As a player, I want clear, brief feedback when something important happens, so that I notice keys, wins, risk and fixes.
#### Acceptance Criteria
1. Skeleton key: WHEN the Model grants a skeleton key, a key icon SHALL pop out of the room (`KEY_POP_MS`) and fly to the HUD key ring (`KEY_FLY_MS`), and the key ring SHALL bump (`RING_BUMP_MS`). The key ring count is the Model's; the fly-in cannot add a key.
2. Cursed key: WHEN the Model grants a cursed key, THE screen SHALL flash purple once (`FLASH_MS`, opacity at most `FLASH_ALPHA`), shake lightly (`SCREEN_SHAKE_PX`, `SCREEN_SHAKE_MS`), and a toast SHALL read "Privilege escalation: a normal token became admin." for `TOAST_MS`. A Tip SHALL explain the cursed key in cloud terms.
3. Win: the pumpkin SHALL bounce (`WIN_BOUNCE_MS`), a candy and confetti burst SHALL play (cap `CONFETTI_PARTICLES`, lifetime `CONFETTI_MS`), the win card SHALL slide in (`CARD_SLIDE_MS`), the score SHALL count up (`COUNT_UP_MS`) to the Model's score, and the rating (PERFECT, GOOD or WANDERING, the Model's rating) SHALL stamp in (`STAMP_MS`). The final values on screen SHALL equal the Model's, shown in text at once for screen readers.
4. Menace level: it SHALL be an animated bar whose fill tweens (`BAR_TWEEN_MS`) to the engine risk score and SHALL pulse (`PULSE_MS`, a slow alpha pulse) when the score is at or above `MENACE_HIGH` (the engine's critical band, read from the engine's severity thresholds, not a new number). The numeric value and the severity word stay in text.
5. Watch the ghost (replay): a floating ghost sprite SHALL follow the replayed route with a slight bob (`BOB_PX`, `BOB_MS`) and a purple trail (cap `TRAIL_PARTICLES`); each corridor SHALL light in turn as the replay reaches it; the ghost SHALL be translucent (`UNLOGGED_MARKER_ALPHA`) on `not logged` steps, as already specified, and the lantern behaviour of lantern-traps SHALL be kept (Requirement 9.8).
6. Red fog: it SHALL spread ring by ring (one ring per `FOG_RING_MS`) with a red overlay using the existing `BLAST_OPACITY` per ring, and the hop labels SHALL pop in (`POP_MS`) as each ring appears. The rings come from the engine's blast radius; the animation order is by hop.
7. Fix approved: a garlic ward SHALL drop onto each sealed corridor (`WARD_DROP_MS`), the corridor SHALL gain bars, the route's trail SHALL dissolve (`DISSOLVE_MS`), and the before/after numbers (paths, risk, exposed data) SHALL count down (`COUNT_UP_MS`), for example 2 to 0. Reset SHALL play the reverse. The corridor states and numbers are the Model's (Fix Result); the animation cannot show a state the Model does not have.
8. Lantern: the unlit lantern SHALL flicker while waiting (`FLICKER_MS`, small alpha and scale variation, cap one sprite per lantern); WHEN the replayed ghost reaches the holder's room it SHALL ignite (`IGNITE_MS`) with the existing glow (`LANTERN_GLOW_ALPHA`, `LANTERN_GLOW_RADIUS_TILES`) and an "ALARM" pulse (`ALARM_PULSE_MS`, at most 2 pulses) when `firstAlertedStep` is set at that step; text strings of `decoys.md` stay unchanged and exact. `LANTERN_BEAT_MS` stays 1100.
9. UI micro-interactions: buttons SHALL have hover and pressed states (`HOVER_MS`, `PRESS_MS`); panels and tabs SHALL transition (`PANEL_MS`); toasts SHALL slide in and out (`TOAST_IN_MS`, `TOAST_OUT_MS`) and stack up to `TOAST_MAX`; the scan loader SHALL show a spooky "Scanning…" state (animated, text-first) while the engine runs and while "Loading the maze" is shown (maze-game Requirement 16.3), never longer than the work takes (no fake delay).
10. Under Reduced motion each effect in this requirement SHALL be replaced by an instant state change or a short fade (at most `REDUCED_FADE_MS`), with no shake, flash, particles or tweens. The toast text and every final value SHALL still appear.

### Requirement 10: Motion safety, performance and non-blocking input
**User Story:** As a player, I want the game to respect my settings and stay responsive, so that animation never gets in my way or makes me unwell.
#### Acceptance Criteria
1. THE app SHALL honour `prefers-reduced-motion: reduce` (read live, so a change applies without reload) AND an in-game "Reduce motion" toggle in the HUD, remembered per browser (`localStorage`, try/catch). Reduced motion is on when either is on. With it on: no shake, no flash, no particles, no tweens (changes appear instantly or with a fade of at most `REDUCED_FADE_MS`), no ambient effects, no pulsing.
2. NO effect SHALL flash more than 3 times in any one-second window. The cursed-key flash, the ALARM pulse, the menace pulse and the win burst SHALL be sequenced so that their combined luminance flashes stay at or below `MAX_FLASHES_PER_SECOND` = 3, enforced by one flash gate in the renderer (`flashGate()`); a unit test SHALL drive the gate with a burst of requests and assert at most 3 pass per second, and a pure function test SHALL check no scripted sequence on any house exceeds the limit.
3. Animations SHALL NOT block input. WHEN a key press, click or Model action arrives during a tween, THE running tween SHALL finish immediately (snap to its end state, no skipped Model step) and the new action SHALL start at once. A queue of at most one pending move is allowed only if the Model has not accepted the move; the Model, not the renderer, accepts moves, and acceptance never waits for a tween.
4. Targets: 60 fps on a normal laptop during a Manor run with effects on. THE renderer SHALL cap live particles at `PARTICLE_CAP` in total (each emitter's cap is in the tokens), SHALL reuse particle emitters and sprites (no per-move allocation of new emitters), and SHALL pause ambient effects and tweens' timers when the tab is hidden (`visibilitychange`) and resume without a jump.
5. A Playwright performance check SHALL record frame times during a scripted Manor run in the real browser with Reduced motion off and SHALL print the median and p95 in the test output (and as a test annotation). It SHALL NOT fail CI on them. A local script `npm run perf` SHALL run the same check and SHALL fail when the median exceeds `PERF_MEDIAN_MS` (20) or the p95 exceeds `PERF_P95_MS` (33), the values in `game-design.md`. CI machines vary, so only the local script gates.
6. The renderer SHALL fall back cleanly: IF Phaser fails or WebGL is lost, THEN the existing fallback (maze-game Requirement 10.6) shows, and no feel code throws into the page.
7. "Lights on" (analyst view) SHALL have no animation, as `game-design.md` already states.

### Requirement 11: Tokens, steering first and assets
**User Story:** As a maintainer, I want every duration and easing named in one place, so that tuning feel never needs a hunt through the code.
#### Acceptance Criteria
1. EVERY duration, easing, distance, count and cap used by this feature (the names in Requirements 8 to 10, for example `MOVE_TWEEN_MS`, `MOVE_EASE`, `CAMERA_FOLLOW_MS`, `FOG_FADE_MS`, `SHAKE_MS`, `SHAKE_PX`, `PARTICLE_CAP`, `TOAST_MS`) SHALL be defined in a "Game feel values" table in `game-design.md` first, then once in `apps/web/src/game/render/motion.ts`, and nowhere else. A test SHALL check the module against the table, and a lint-style test SHALL fail on a numeric literal duration (setTimeout, tween `duration`, `delay`) outside `motion.ts` in `render/` and `ui/`.
2. Easing names SHALL be from a closed list in the table (for example `linear`, `quad-out`, `cubic-out`, `back-out`, `sine-in-out`), each mapped to the Phaser ease and a CSS cubic-bezier.
3. Reduced-motion values (`REDUCED_FADE_MS`) and the flash gate (`MAX_FLASHES_PER_SECOND`) SHALL be in the same table.
4. New colours SHALL be existing tokens only (no hard-coded hex); the purple flash and trail use `accent`, the red fog `blast`/`critical`, the pumpkin `crown-jewel`, as in the existing tokens. Any new token is added to the colour token table and the Tailwind theme first, with a contrast check.
5. Assets SHALL be CC0 or original. Every asset (sprites, particles, icons, fonts, any sound) SHALL be listed in `apps/web/src/game/CREDITS.md` with source, author, licence and URL, and a test SHALL fail when a file in the asset folder is not listed. No audio file ships unless Requirement 13.2 is built.
6. Halloween names SHALL stay in `theme.ts` and the render/UI labels that read it; motion code uses plain names (`keyFly`, `wardDrop`, not `skeletonKeyFly`).

### Requirement 12: Tests and evidence
**User Story:** As a maintainer, I want deterministic tests for the new behaviour and proof of what it looks like, so that I can trust and judge the work.
#### Acceptance Criteria
1. Playwright SHALL run these new tests with `reducedMotion: 'reduce'` in the project config for determinism: the Intro (first run shows it, Skip hides it, a reload does not show it, How to play reopens it, Replay tutorial resets it and the coach marks, storage throwing still works), the win card button "Now seal it" opening the Fix tab with the chosen choke point, the coach marks on Manor only once, Tips present for every HUD item and legend element (hover and focus), plurals, the real keyboard flow (Requirement 2.6), the focus ring, and input not blocked during an animation.
2. A separate Playwright project with motion ON SHALL run only: the "input not blocked during animation" test (press keys quickly during a move tween and assert the final position equals the Model's after the sequence), the performance smoke (Requirement 10.5) and the screenshot/GIF capture.
3. Vitest SHALL cover: motion token table sync, plural helper, label layout (no overlap), contrast of type labels, the flash gate, the Intro and coach-mark storage logic (storage throws, unavailable), the Reduce motion setting logic, and the model-unchanged test of Requirement 1.3.
4. Each stop SHALL carry evidence made with the Playwright MCP server in a real browser: stop 2 with screenshots (Intro, a Tip, focus ring, reachable-room pulse, labels not overlapping, a keyboard move after clicks), stop 3 with a short GIF of a full Manor run and of the Asylum fix (screen recordings saved under `docs/media/`, small enough to commit, listed in `CREDITS.md` as original).
5. `npm test`, `npm run lint` and the Playwright suites SHALL pass before each stop. The existing maze, fix and lantern Playwright specs SHALL be updated only where the new Intro or focus behaviour requires (for example, a helper that dismisses the Intro by setting the storage key or clicking Skip), never loosened.
6. Playwright tests for the feature SHALL not rely on `.focus()` to place focus (Requirement 2.8), and SHALL not use fixed sleeps; they wait on `window.__hcTest.maze` state (including the `animations` flag) or on visible text.

### Requirement 13 (P3, optional `*`): Ambience and sound
1. (*) Ambient effects: a light torch flicker on wall torches, drifting fog particles and a vignette. Capped by the token table, off under Reduced motion, paused when the tab is hidden, never covering room text or lowering label contrast below Requirement 6.2.
2. (*) Sound effects (footsteps, door creak, key jingle, alarm): CC0 or original, off by default, with a mute toggle in the HUD remembered per browser, never autoplay before a user gesture (browser rule), no sound under any state the player has not switched on, volume token in the table, all files listed in `CREDITS.md`. Sound cues SHALL never be the only carrier of a fact.
3. (*) The Reduce motion toggle SHALL also turn off ambient effects; sound has its own toggle.

## Order, commits and review stops
1. Tasks follow P0, P1, P2, P3 in that order. Within P1 the steering wording (Requirement 5.1) and the token table (Requirement 11.1) are the first task and are committed alone.
2. One commit per task, with a message that names the task. Nothing is pushed without asking.
3. Stops, where work waits for the user: (1) after this requirements document; (2) after P0 and P1, with screenshots; (3) after P2, with GIFs of a full Manor run and the Asylum fix.

## Decisions taken (from the user's answers to the requirements stop)
1. docs/PLAYTEST_NOTES.md holds the six playtest findings as rows; the user adds more while playing, and new rows join Requirement 6 or 7.
2. Intro card 3 reads "Reach a golden pumpkin: sensitive data. Then switch sides and seal the route."; the win card has "Now seal it" (Requirement 7.4); the coach marks end on that button (Requirement 4.1). The wording is already in game-design.md.
3. "Replay tutorial" lives inside the How to play dialog only (Requirement 3.4).
4. The frame-time check reports the median and p95 and never fails CI; only the local 
pm run perf fails, at 20 ms and 33 ms (Requirement 10.5).