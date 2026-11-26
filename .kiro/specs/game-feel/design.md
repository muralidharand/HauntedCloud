# Design Document

## Overview
`game-feel` adds a feedback layer and an explanation layer around the existing maze. It changes no game rule. The Model (`apps/web/src/game/model/`) and the engine stay as they are. Everything new reads Model state, and nothing writes to it.

Wording and tokens are already in `.kiro/steering/game-design.md` ("Plain meanings, intro and first-run wording" and "Game feel values"). The code reads them from two modules, `ui/copy.ts` (strings) and `render/motion.ts` (numbers), and a test keeps each module in sync with its steering table.

Facts about the current code that shape this design (read from the repo, 2025-11):
- `MazeView.tsx` handles keys with a React `onKeyDown` on the host `<div tabIndex=0>`. The HUD buttons are outside that div, in `Hud.tsx`.
- `e2e/maze.spec.ts` places focus with `page.getByTestId('maze-canvas').focus()` before pressing keys.
- `MazeScene.redraw()` runs on every snapshot. It calls `clearDynamic()`, which runs `this.tweens.killAll()` and destroys every dynamic object, then draws everything again.
- The scene already has three loose literals for motion (650 and 600 ms lantern tweens, the marker) and reads `snapshot.reducedMotion`, which `MazeView` takes from `matchMedia` only.
- `MazeHost.tsx` auto-advances the ghost replay unless `prefers-reduced-motion` matches.
- Fixing opens the Fix tab through `onStartFix(stepKey(choke))`, which dispatches `fix-start` with a `choke` selection in `AnalystApp`. The F key already uses it.
- `Dialog.tsx` (analyst) wraps a native `<dialog>` with `showModal`, which traps focus and restores it to the opener.
- `maze.chokePoints.edges` are engine `ChokeStep`s with `fixCost`, `closes`, `closesPaths`, `from`, `to`, `kind`. `maze.topPath` is the top attack path.

## Architecture

```
Model (pure, unchanged)
   |  state: maze, run, keys, score, fix numbers
   v
render/events.ts      deriveEvents(prev, next, action) -> MotionEvent[]      pure, no Phaser, no DOM
   |                                  |
   v                                  v
render/director.ts (Phaser)        ui/motion-dom.ts (React + Web Animations API)
 persistent effects layer           key fly, toasts, count-up, win card, bars, micro-interactions
   |                                  |
   +---------- render/motion.ts: tokens, easings, flashGate, reduced-motion store, settle registry
```

Two rules keep animation from deciding anything:
1. `deriveEvents` is a function of two Model snapshots and the last action. It returns events such as `moved`, `blocked`, `revealed`, `keyGranted`, `won`, `fixApplied`, `fixReset`, `replayStep`, `lanternLit`. It reads, never writes. A test deep-freezes its inputs.
2. Every effect ends in the state the Model (or `redraw`) already shows. Static drawing stays in `redraw()` and always draws the final state. Effects are decoration on top of that, and they can be skipped or finished at any moment without changing what the screen means.

### The scene's redraw problem
`redraw()` kills all tweens and rebuilds the dynamic objects on each snapshot, so effects cannot live in that list. The design:
- `MazeScene` gets a second, persistent container, the effects layer (depth above the dynamic objects, never cleared by `redraw`).
- `clearDynamic()` stops using `tweens.killAll()`. It calls `tweens.killTweensOf(obj)` for each object it destroys. Tweens owned by the director are tracked in the director and are not killed by a redraw.
- The marker moves from the dynamic list to the effects layer (a persistent sprite). `redraw` sets its resting position from the Model (`run.path.at(-1)`); a move tween only changes where it is drawn on the way there.
- Pulses of reachable rooms and the hover highlight are persistent sprites too, repositioned on snapshot (a pooled set, not recreated).

### Settle (animations never block input)
`motion.ts` keeps a registry of active effects (Phaser tweens by the director, Web Animations by the DOM helper). `settleAll()` finishes each at its end state (`tween.complete()`, `animation.finish()`). It is called:
- at the start of every key, click and HUD action, before the action is sent to the Model (`MazeView` input path, the HUD click wrapper);
- at the start of `setSnapshot`, before new events play.
The Model has already accepted the action by the time its animation would run, so a tween can never delay acceptance. A move pressed during a move tween finishes the first tween and starts the second. `window.__hcMaze` gains a read-only `animating: number` (count of active effects) next to the existing `animations` flag, and the tests wait on it.

## P0: Keyboard

### Reproduce first (task 1, findings go into this section)
With the Playwright MCP server in a real browser: choose Manor with a click, click Restart, click Enter through, press `s`. After each click record `document.activeElement` (tag, test id), whether `maze-canvas` has focus, and whether the key moved the marker (`__hcMaze`). The expected result is that the key does nothing and focus is on a HUD button.

**Observed (task 1.1, Chrome via the Playwright MCP server, real clicks, Manor):** after Restart and "Enter through", `document.activeElement` is `BODY` (the clicked button was removed by the re-render), and `s` and `ArrowDown` are dispatched with the target `BODY`; the marker does not move. Clicking the middle of the canvas also leaves focus on `BODY`. So the host div never gets focus after a real click, and its React `onKeyDown` never sees the key. H1 (Phaser keeps the canvas click from moving focus) and H2 (focus lost from a removed button) both hold; H3 (keyboard plugin) is not involved, the event never reaches the page's maze handler. A second finding from the fix: the click handler that returns focus must run in the capture phase, because the re-render has already detached the clicked button when a bubbling listener runs.
Hypotheses to confirm or discard, in order of likelihood:
1. H1. Phaser's mouse manager calls `preventDefault` on `mousedown` over the canvas (its default), so clicking the canvas does not focus the host div. Focus stays on the last HUD button (Restart). That button is outside the host, so the host's React `onKeyDown` never sees the key. Fits "only the mouse works".
2. H2. After HUD clicks, focus sits on the button and the keys bubble to `document`, not to the host. Same effect as H1.
3. H3. Phaser's keyboard plugin consumes keys. Unlikely (the scene adds no keys), but checked in the reproduction by logging `keydown` at `window` in the capture phase.

### Why the existing test passed
`maze.spec.ts` calls `.focus()` on `maze-canvas` after choosing the house and never clicks a HUD button or the canvas before pressing keys. Programmatic `.focus()` puts focus exactly where the handler is, so it bypasses the one thing that breaks (focus lost by a real click). The new test removes that shortcut. To be confirmed by the reproduction.

### Fix (independent of which hypothesis holds)
1. **Document-level key listener.** `MazeView` registers one `keydown` listener on `window` in the capture phase for the life of the mounted maze (unmounted with the maze, so "Lights on" removes it). It uses the latest props through the existing `latest` ref. The React `onKeyDown` on the host is removed, so there is one code path. It returns early when:
   - modifiers (ctrl, meta, alt) are held, or `event.defaultPrevented`, or `event.isComposing`;
   - the target is `input`, `textarea`, `select` or `[contenteditable]`;
   - the target is inside an open `dialog` or a `[role=dialog]` (Intro, How to play, analyst drawers);
   - the target is a `button`, `a`, `summary` or `[role=tab]` and the key is Enter or Space (the control keeps its normal behaviour; after the click, focus returns to the maze, see 3).
   Handled keys call `preventDefault`. `stopPropagation` is not used.
2. **Focusable host with a visible ring.** The host keeps `tabIndex=0`, takes focus when the maze becomes ready (unless the Intro is open), and shows its ring on `:focus` (not only `:focus-visible`, because a mouse-focused `div` does not match `:focus-visible`). The ring is an inset 3 px `accent` outline (`outline-offset: -3px`) because the host fills an `overflow-hidden` section and an outer outline would be clipped. `accent` on `background` is about 5.6:1, above the 3:1 non-text minimum; a test computes it from the tokens.
3. **Focus return.** A `useMazeFocus()` hook exposes `focusMaze()`. One delegated click listener on the HUD container and the panels calls `requestAnimationFrame(focusMaze)` after any click on a `button` that does not carry `data-keeps-focus` (used by the Intro opener, text inputs and the Fix tab controls that open a dialog). Phaser's `pointerup` handler calls `focusMaze()` for room and corridor clicks. Dialog `onClose` calls `focusMaze()`. `focusMaze()` uses `focus({ preventScroll: true })` and does nothing when focus is already in a text field.
4. **No dependency on Phaser's keyboard plugin.** The key path is DOM event, then the existing `RunAction` dispatch, exactly like a click.

### Tests
- `e2e/keyboard-real.spec.ts`: choose house by click, click Restart, click Enter through, press `s` and arrows, assert `__hcMaze` moved; repeat after clicking a room, a tab and Lights on and off. A guard asserts `page.evaluate(() => document.activeElement?.dataset.testid)` is `maze-canvas` after each click. It must fail on the old code.
- A Vitest test of the key filter, extracted as a pure `shouldHandleKey(event-like)`.

## P1: Understanding

### Storage and preferences (`ui/storage.ts`)
`readFlag(key)`, `writeFlag(key, value)`, `clearFlag(key)` wrap `localStorage` in try/catch. On failure they use an in-memory `Map` for the page load, so the Intro shows once per load and nothing throws. Keys are in `game-design.md` ("Storage keys"). Reduce motion uses the same module.

### Intro and coach marks (`ui/Onboarding.tsx`, `ui/onboarding.ts`)
- `onboarding.ts` is a pure reducer: `{ introSeen, coachDone, intro: 'closed' | { card: 0|1|2 }, mark: null | 0|1|2|3 }` with actions `open-intro`, `next`, `back`, `skip`, `finish`, `replay-tutorial`, and a pure `markFor(state, facts)` that decides which mark to show from Model facts (`status`, `keys.skeleton > 0`, a crown jewel room revealed, `status === 'won'`, `sealTarget !== null`). If a later fact is true while an earlier mark is pending, the earlier mark is dropped. Unit tests cover it, including storage that throws.
- The Intro is a native `<dialog>` (reusing the pattern of the analyst `Dialog`), `role="dialog"`, labelled, three cards, Next/Back/Skip, Enter/Right/Left/Escape. It opens on first maze view and on the "How to play" button. The "How to play" dialog is the same dialog plus the glossary (below) and a "Replay tutorial" button that clears `intro-seen` and `coach-seen`. It is never a main HUD control.
- Coach marks are a callout with an arrow and a Skip. Targets: DOM anchors by `data-coach="key-ring" | "seal"`; canvas anchors (door, pumpkin) through `MazeGame.screenPosition(roomId)` (the scene already exposes it), refreshed in one `requestAnimationFrame` loop that runs only while a mark is visible. They are `pointer-events: none` except Skip, so they never block play. Only on `manor`. The last mark points at "Now seal it" on the win card.

### Goal line, win card and "Now seal it" (`ui/GoalLine.tsx`, `ui/WinCard.tsx`, `ui/seal.ts`)
- `GoalLine` is a text line chosen from `run.status` and `maze.phase` with the strings of `game-design.md`.
- `WinCard` replaces the `win-panel` paragraph and keeps `data-testid="win-panel"` and the existing sentence ("You reached a crown jewel in N rooms. Your weight is ..."), preceded by "You reached the data." It adds the primary button `data-testid="seal-it"`.
- `sealTarget(maze): ChokeStep | null` is pure and reads engine data only: filter `maze.chokePoints.edges` to steps whose `closesPaths` contains `maze.topPath.id`; sort by `fixCost` ascending, `closes` descending, then `stepKey` in code-unit order; return the first. The button calls the existing `onStartFix(stepKey(step))`. When it returns `null` the button is hidden and the card shows the fallback sentence. After the click, `focusMaze()` is not called (the Fix tab takes focus); returning to the maze focuses the host.

### Tips and the glossary (`ui/Tip.tsx`, `ui/copy.ts`)
- `copy.ts` holds `TIPS: Record<TipId, { name, meaning, cloud }>` mirrored from the steering table. A test fails if an id used by `<Tip id=...>` is missing, if any text is empty or over 200 characters, or if the table and `game-design.md` disagree on an item name.
- `<Tip id>` wraps an element. It shows on pointer hover, on focus, and on tap. It closes on Escape and on pointer leave (hoverable, so it does not vanish when the pointer moves onto it, WCAG 1.4.13). It is linked with `aria-describedby` to a visually hidden copy of the text. Placement is computed once on open to stay inside the viewport.
- Interactive items (buttons, tabs) are Tab stops already. Non-interactive readouts (`<p>`) get hover and tap tips and a screen-reader description; they are not made Tab stops, to avoid ten extra stops. Keyboard users reach the same texts in the glossary inside the How to play dialog (a list built from `TIPS`). This is the answer to "tooltip on every item" for keyboard and screen-reader users. Requirement 5.3 is adjusted to say so.
- Canvas items (rooms, corridors, door and pumpkin icons, bridge badges) use one DOM `CanvasTip` fed by the scene's hover callback (`onHover({ kind, id } | null)`) with the screen position from `screenPosition`.
- Plurals: `plural(n, one, other)` in `ui/plural.ts`. A test greps the UI for template strings of the form `${n} <word>s` and checks each count label goes through it. The maze builds `closes X of Y path(s)` from `closes` and `of`; the engine's `closesLabel` is not touched (the analyst view still prints "1 of 1 paths").

### Rooms, labels and affordances
- **Names.** `fitText(name, maxPx, measure)` (pure given a `measure` function) truncates with an ellipsis, and the scene marks the room as `truncated`. Hovering any room shows `CanvasTip` with the full name and its type meaning. While choosing, the keyboard-focused entry shows its tip. While playing, the current room's full name is in the HUD position line, which wraps. The Exits and Rooms panels already carry full names as text. Requirement 6.1 is adjusted to this (rooms are not DOM-focusable).
- **Type labels.** Colour comes from `text` on a backing plate of `surface` at 0.85 alpha; a Vitest test computes the contrast of every label/backing pair and the minimum on-screen size (world font size times the minimum fitted zoom of 1.5).
- **Label layout.** `render/labels.ts` exports pure `layoutLabels(items)`. Each item has an id, priority, anchor point (corridor midpoint or a room edge), width and height. It places labels in priority order on a fixed ladder (centre, then stacked above, then below, then nudged along the route), never intersecting a placed one, and returns hidden ids for a "+N" chip. The scene's `drawLink` and room label code call it. A unit test runs it on all three houses (labels from the real maze) in the default state and with fix, fog and replay overlays and asserts no two boxes intersect.
- **Reachable rooms.** The set comes from the Model's exits function that the Exits panel already uses (named in the task after reading `model/directions.ts`). A pooled set of outline sprites pulses with `REACHABLE_PULSE_MS`. Under reduced motion the outline is static. Hover over a reachable room: `setDefaultCursor('pointer')` and a highlight sprite along that corridor's route cells.

## P2: Animations

### Motion module (`render/motion.ts`)
Plain TypeScript, no Phaser or React import, so both the scene and the HUD import it. It exports:
- every token of the "Game feel values" table, and the `EASE` map (`name -> { phaser, css }`);
- `reducedMotionStore` (external store: `get()`, `subscribe()`; true when the OS setting or the stored toggle is on; listens to `matchMedia('(prefers-reduced-motion: reduce)')` changes) and `useReducedMotion()` (a `useSyncExternalStore` hook, in `ui/`);
- `createFlashGate(now, max = MAX_FLASHES_PER_SECOND, windowMs = 1000)`: a sliding window; `request()` returns true when a flash may play. The cursed-key flash, the alarm pulse and the win burst call it; a denied request skips the flash (the toast and text still appear);
- `settleRegistry`.
`MazeView` passes `reducedMotion` from the store to the scene (replacing its own `matchMedia` read). `MazeHost`'s replay timer uses the same store, so the in-game toggle also turns auto-advance off. A test fails on a numeric literal duration in `render/` and `ui/` outside `motion.ts` (a regex over `duration:`, `delay:`, `setTimeout(`, `animate(` calls).

### Director (`render/director.ts`)
Owns the persistent effects layer, the marker, the ghost sprite, three pooled emitters (puff, confetti, trail; the sum of their max live particles is at most `PARTICLE_CAP`) and the flash gate. `play(events)` maps each event:

| Event | Effect (tokens in `game-design.md`) |
| --- | --- |
| `moved` | marker follows the corridor's route cells in order (`MOVE_TWEEN_MS`), camera follows (`CAMERA_FOLLOW_MS`), dust puff at arrival |
| `blocked` | marker shake, ward glow if the corridor is warded; the existing note stays |
| `revealed` | rooms and routes fade in (`FOG_FADE_MS`) by tweening the fog cover's alpha for those cells; "?" fades out |
| `keyGranted` | emits `onKeyFly(from screen pos, kind)` to the DOM layer; cursed key also asks the flash gate for the purple flash and starts the screen shake |
| `won` | pumpkin bounce, confetti burst (gate checked), then emits `onWin` to the DOM layer |
| `fixApplied` / `fixReset` | ward drop on each newly warded corridor, bars fade in, previous trail overlay dissolves; reverse for reset; emits count-down values to the DOM layer |
| `replayStep` | ghost sprite bobs along the step, trail particles, corridor lights; translucent when the step is `logged === false` (`markerAlpha` from the Model) |
| `lanternLit` | ignite glow, "ALARM" pulse (twice at most, gate checked) when `firstAlertedStep` is set at that step |
Under reduced motion every row collapses to: set the final state at once, with an alpha fade of `REDUCED_FADE_MS` at most, and no particles.

The scene's moving parts that exist today (lantern flicker, glow) move into the director and read their durations from `motion.ts`.

### DOM effects (`ui/motion-dom.ts`)
Web Animations API (`element.animate`), no library. Helper `animateEl(el, keyframes, { ms, ease })` registers the animation with `settleRegistry` and returns a promise. Used for: the key fly (a fixed-position clone from the scene's room position to the key ring's `getBoundingClientRect()`, then `RING_BUMP_MS` on the ring), toasts (stack of at most `TOAST_MAX`, `role="status"`), win card slide, rating stamp, `useCountUp(target, ms)` (rAF; the final number is rendered in text at once for screen readers through `aria-label`), the menace bar (`transform: scaleX`, pulse when the engine's severity is critical), and button/tab hover and press states (CSS `transition` using token values exposed as CSS variables set once from `motion.ts`). The "Scanning…" loader is CSS-only (text first, a ghost glyph that bobs), shown in the picker's existing `busy` state and the "Loading the maze" state, with no minimum display time.
Under reduced motion the helpers set the end state immediately (or a `REDUCED_FADE_MS` opacity fade) and never start rAF loops.

### Performance and visibility
- No per-move allocation of emitters or sprites: pools are created once in `create()`.
- Hover and pulse use sprites in the effects layer; hovering never calls `redraw()`.
- On `visibilitychange` hidden: `tweens.pauseAll()`, ambient emitters stop, DOM looping animations get `animation-play-state: paused` through a `data-hc-hidden` attribute on `<html>`; they resume on visible without a jump (Phaser's time delta is clamped).
- `npm run perf` (local): runs `e2e/perf.spec.ts` with `HC_PERF_STRICT=1`. The spec scripts a Manor run with motion on, measures frame times with `requestAnimationFrame` deltas in the page, prints median and p95, attaches them as a test annotation, and fails only when `HC_PERF_STRICT` is set and median exceeds `PERF_MEDIAN_MS` or p95 exceeds `PERF_P95_MS`. CI never sets it.

## P3 (optional, `*`)
Torch flicker and drifting fog are two more pooled emitters inside the same cap, off under reduced motion and when hidden. Sound is a `SoundBank` that loads nothing until the player turns it on (a user gesture), has a mute toggle stored under its key, and plays only from events of `deriveEvents`. All assets are CC0 or original and listed in `CREDITS.md`; a test fails for an unlisted file.

## Data and interfaces (new or changed)
| File | Purpose |
| --- | --- |
| `render/motion.ts` | tokens, easings, flash gate, reduced-motion store, settle registry |
| `render/events.ts` | pure `deriveEvents(prev, next, action)` and the `MotionEvent` type |
| `render/director.ts` | persistent effects layer and effect playback |
| `render/labels.ts` | pure label layout and `fitText` |
| `render/MazeScene.ts` | changed: effects layer, per-object tween kill, hover and pointer callbacks, uses `labels.ts` |
| `render/boot.ts` | `MazeGame` gains `settle()`, `screenPosition(id)`, and the new callbacks |
| `ui/MazeView.tsx` | changed: window key listener, focus management, input path calls `settle()` |
| `ui/Hud.tsx`, `ui/Panels.tsx`, `ui/MazeHost.tsx` | changed: Tips, plurals, goal line, win card, How to play, Reduce motion toggle |
| `ui/copy.ts`, `ui/plural.ts`, `ui/storage.ts`, `ui/Tip.tsx`, `ui/Onboarding.tsx`, `ui/onboarding.ts`, `ui/GoalLine.tsx`, `ui/WinCard.tsx`, `ui/seal.ts`, `ui/motion-dom.ts` | new |
| `test-hook.ts` | changed, read-only: `animating`, `reducedMotion`, `focus` (active element test id), `intro`, `mark` |
| `e2e/*.spec.ts`, `playwright.config.ts` | new specs; default project runs with `reducedMotion: 'reduce'`; a second project `motion` runs the animation and perf specs without it; an `e2e/fixtures.ts` helper pre-sets the Intro and coach storage keys so existing specs are not blocked |
| `docs/media/`, `CREDITS.md` | GIFs (original, made with the Playwright MCP server) and asset credits |

No change to `packages/engine/src/`, `model/` rules or the three answer keys.

## Correctness and tests (mapped to the requirements)
- R1: `model-unchanged.test.ts` runs a fixed action script per house through the Model with `deriveEvents` called after each step on deep-frozen state, and compares the Model state and the hook output with a run that never imports the motion code. A path test fails when `model/` imports from `render/` or `ui/`, and when the feature's commits touch `packages/engine/src/` or model rule files.
- R2: `keyboard-real.spec.ts`, `shouldHandleKey` unit test.
- R3 to R7: `onboarding.test.ts` (reducer, storage throws, replay tutorial), `copy.test.ts` (tips complete and in sync), `plural.test.ts`, `labels.test.ts` (no overlap on all houses and overlays), `contrast.test.ts`, `seal.test.ts`, Playwright specs for the Intro (first run, Skip, reload, How to play, Replay tutorial), the coach marks on Manor only, tips on hover and focus, "Now seal it" opening the Fix tab with the chosen choke point.
- R8, R9: `events.test.ts` (each Model transition gives the right events; a blocked move gives `blocked` and no state change), `flash-gate.test.ts` (a burst of requests passes at most 3 per second), motion-project Playwright spec for input during a tween (press keys quickly; final position equals the Model's; `animating` reaches 0).
- R10: reduced-motion store test (OS setting, toggle, either), a Playwright run in the default project that asserts no effect starts (`animating` stays 0).
- R11: `motion.test.ts` keeps `motion.ts` and the steering table in sync; the literal-duration test; the CREDITS test.

## Risks and decisions
- **Default `reducedMotion: 'reduce'` changes existing specs.** The replay auto-advance is off under reduced motion, so existing specs that wait for it must use "Next step" (the manual path already exists). They are fixed in the task that changes the config, never loosened.
- **`redraw()` rebuilding everything** is the main technical risk. The persistent layer and per-object tween kill are the first scene change and are tested before any effect is added.
- **Focus return after every click** could fight dialogs and the Fix tab. `data-keeps-focus` is the escape hatch; the keyboard-real spec checks the Fix tab and the dialogs.
- **Tips on non-focusable text** are not Tab stops by design (see above); the glossary is the keyboard route.
- **Legend.** The maze has no separate legend panel today (the analyst view has `Legend.tsx`). The glossary in How to play plays that role; if a legend appears in the maze while building, its items join `TIPS`.
- **The analyst view** still prints the engine's "closes 1 of 1 paths". That is outside this spec and listed here so it is not mistaken for a miss.
- **GIF capture** uses the Playwright MCP server on the motion project; file size is kept small (cropped, low frame rate) before committing under `docs/media/`.

## Changes made while building P0 and P1 (the code is the truth where this differs from the text above)
- **Tips are not hoverable.** The bubble ignores the pointer (`pointer-events: none`). A bubble you can hover covers the controls beside and below its anchor (found by a Playwright test that could not reach the next item). The same text is in the glossary of the How to play dialog and is read by screen readers. Requirement 5.3 "hoverable" is dropped for this reason.
- **File names.** The help dialog is `ui/HelpDialog.tsx` (a file called `Onboarding.tsx` next to `onboarding.ts` breaks `tsc` on Windows, which ignores case). The coach mark is `ui/CoachMark.tsx`; its target elements carry `data-coach`; for a room on the canvas `MazeView` keeps an invisible anchor element on the room's screen position.
- **"Now seal it" reads corridors.** The maze has no `chokePoints` list; `sealTarget` collects the `ChokeStep`s that the corridors carry (the engine's top choke points) and applies the rule of the steering file.
- **Coach marks** outline the target element and place the callout below it, or below the whole HUD when the target is inside the HUD, so the callout never covers the HUD buttons. The key mark is not dropped when the pumpkin comes into view (on Manor both happen at once).
- **Labels.** Room names, type labels and corridor labels are `text` on a `surface` plate, so their contrast does not depend on what is behind them. Each tag of a corridor is its own label; `layoutLabels` stacks them. The player marker moved to the lower left corner of its room so it no longer covers the name.
- **Minimap** has no tip (it is decorative, `aria-hidden`, and ignores the pointer); its meaning is in the glossary.
- **Storage.** The game now stores four named preference flags in `localStorage` through `ui/storage.ts`. The two safety tests that forbade any storage now allow that one module and check that it holds only those keys.
- **Test runs.** The default Playwright project runs with reduced motion and with the intro and coach marks marked as seen (`storageState` in the config). The lantern test steps the replay with "Next step". `HC_E2E_URL` runs the specs against a dev server started with `NEXT_PUBLIC_E2E=1`.
## Changes made while building P2
- **Events.** `render/events.ts` (`deriveEvents`) works as designed; the scene calls it in `setSnapshot` after `settleAll()`. A refused move is told apart from other notes by the last action, which the HUD's action wrapper records (`noteAction`) and the scene reads once (`takeLastAction`).
- **The marker and the ghost** are persistent sprites of the director (`render/director.ts`), not part of the redraw list. `redraw` no longer calls `tweens.killAll()`; it kills only the tweens of the objects it destroys.
- **Camera.** A smooth `pan` of `CAMERA_FOLLOW_MS` when the camera follows the player; finished at once by a settle; a jump under reduced motion.
- **Red fog** overlays and hop labels moved from the redraw into the director, so a ring can appear after the ring before it (`FOG_RING_MS` apart). The overlay opacity per ring is still `BLAST_OPACITY`.
- **A sealed corridor shows through the fog.** After a fix is approved the run starts again at the doors, so the fog would hide the corridor the fix sealed and the ward would drop into darkness. A warded corridor is drawn even when its rooms are hidden (the rooms stay hidden; the Model's revealed set is unchanged), and the camera moves to the first sealed corridor. This follows the exception the lantern already has (a lit lantern shows through the fog).
- **Coach mark on a room off screen** points at the canvas edge on the room's side (the anchor is clamped to the canvas).
- **Menace bar** pulses while the engine calls the top path `critical` (`pathSeverity`); there is no separate score threshold.
- **Toasts** wait `TOAST_MS` and are not ended by a settle (a key press would otherwise clear the cursed-key message before it can be read).
- **Page effects** (key flight, flash, toasts, count-up, slide, stamp) use the Web Animations API through `ui/motion-dom.tsx`; CSS variables for hover, press, panel and bar timings are published from `motion.ts` by `ui/MotionVars.tsx`, which also sets `data-reduced-motion` and `data-hc-hidden` on `<html>`.
- **Test hook** additions (read-only): `tweens()` (Phaser tweens running, 0 under reduced motion) and `fog()` (red fog overlays with hop and opacity).
- **Frame times** (the `motion` Playwright project, dev server, this laptop): median 16.7 ms, p95 16.7 ms over 467 frames. `npm run perf` fails above 20 ms / 33 ms; CI only prints the numbers.
## Changes made in P3 and the final check
- **Ambient layer** in the director (`syncAmbient`): one torch on the wall above each seen room (at most `TORCH_MAX`), a soft canvas-gradient fog texture (`fog-puff`, linear filtering, so pixel-art scaling does not make blocks), and a static DOM vignette over the maze. Rule zero has a written exception for it in `game-design.md`. The vignette was 0.55 in the first proposal; the AA test at the darkest corner failed (3.8:1), so it is 0.45 (5.2:1).
- **Sound** (`ui/sound.ts`, `ui/SoundToggle.tsx`): HTMLAudioElement in the page layer; Phaser keeps `noAudio: true`. The director emits `sound` page effects from the motion events (`moved`, `keyGranted`, a ward bump or a fix, a decoy alarm); they play only when sound is on. The safety test now allows exactly the four credited files.
- **Toasts** are buttons (click closes them) in a stack with no live region of its own; a separate polite live region, mounted with the maze, announces the newest text.
- **Lint** ignores `.next-dev-e2e/` (the dev server build used with `HC_E2E_URL`).

## Revisions after implementation

- **P0 keyboard root cause** (reproduced with the Playwright MCP server and real clicks): after Restart and "Enter through", focus is on `BODY` because the clicked button is removed by the re-render. The old keyboard test passed because it called `.focus()` on the maze first. Fix: one capture-phase `keydown` listener on the window (`ui/keys.ts`, `shouldHandleKey`), focus returned to the maze by a capture-phase click listener, and an inset focus ring. `e2e/keyboard-real.spec.ts` never calls `.focus()`.
- **Decisions made at the review stops** went into `game-design.md` before the code: the cursed-key toast stays 4 s and closes on click; an off-screen coach mark points from the canvas edge with an arrow; the sealed corridor stays visible through the fog.
- **Tests caught two real problems:** the first vignette made corner labels fail WCAG AA (3.8:1), and a Playwright tip test showed that hoverable tip bubbles covered the next control.
- **P3 was built** (optional tasks 20.1 and 20.2): ambient torches, drifting fog and a vignette, and four CC0 sound effects by Kenney, off by default with a "Sound" toggle. The ambient effects are a documented exception to the "Rule zero" of the spec and are checked for contrast.
- **Preferences** (intro seen, coach marks done, reduce motion, sound) are the four `localStorage` flags in `ui/storage.ts`; see `maze-game`.
- **Evidence:** screenshots after P1, two GIFs (`docs/media/manor-run.gif`, `asylum-fix.gif`) recorded from a real browser with the Playwright MCP server and joined by `apps/web/scripts/frames-to-gif.mjs`.
- **`HC_E2E_URL`** lets Playwright run against a dev server started with `NEXT_PUBLIC_E2E=1`. Two specs that depend on dev-server timing fail there; the full suite passes with the normal two-build run.
- **Model unchanged:** `model-unchanged.test.ts` runs a fixed action script through the Model with the motion modules imported, and a path test keeps `model/` from importing `render/` or `ui/`.
