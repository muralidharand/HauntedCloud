# Implementation Plan
Order: P0 keyboard (1), steering sync and the safe base (2), P1 understanding (3 to 8), review stop 2 (9), P2 animations (10 to 18), review stop 3 (19), P3 optional (20), final check (21). Requirement numbers refer to `requirements.md`; design sections to `design.md`. Commit after each top-level task, with a message that names it. Do not push without asking.
Already done (do not redo): the wording tables and the "Game feel values" table in `.kiro/steering/game-design.md`; the six findings in `docs/PLAYTEST_NOTES.md`.
Conventions: no change under `packages/engine/src/` or to the rules in `apps/web/src/game/model/`. Durations only from `render/motion.ts`. Halloween names only in `theme.ts` and labels that read it. Tests never use `.focus()` to place focus and never use fixed sleeps. Look at the real game with the Playwright MCP server while building; the specs are the permanent record. A test that disagrees with an answer key reports it and never edits the key.
STOPS: after task 9 (screenshots), after task 19 (GIFs). Wait for the user at each.

- [x] 1. P0: keyboard works after real mouse use
  - [x] 1.1 Reproduce in a real browser with the Playwright MCP server: choose Manor by click, click Restart, click Enter through, press `s` and the arrows. After each click record the active element, whether `maze-canvas` has focus, and whether the marker moved. Write the observed cause (H1, H2 or H3 of the design) into the "Reproduce first" section of `design.md`
    - _Requirements: 2.1_
  - [x] 1.2 Add `e2e/keyboard-real.spec.ts` with the real flow of Requirement 2.6 (after Restart, Enter through, a room click, a tab click, Lights on and off) and a guard that the active element is the maze after each click. Run it and confirm it FAILS on the current code
    - _Requirements: 2.6, 2.8, 12.6_
  - [x] 1.3 Extract a pure `shouldHandleKey(event-like)` with a Vitest test (modifiers, text inputs, dialogs, Enter or Space on a button, `defaultPrevented`, composing)
    - _Requirements: 2.4_
  - [x] 1.4 Replace the host `onKeyDown` in `MazeView.tsx` with one `window` capture-phase `keydown` listener that uses the `latest` ref, calls `preventDefault` only for handled keys, and is removed on unmount
    - _Requirements: 2.4, 2.5_
  - [x] 1.5 Add `useMazeFocus()` and `focusMaze()`: focus the host when the maze is ready; a delegated click listener on the HUD and panels returns focus after any button click unless `data-keeps-focus`; Phaser pointerup (room and corridor clicks) and dialog close call it. Show an inset 3 px `accent` focus ring on `:focus`. Add a test that computes the ring contrast from the tokens
    - _Requirements: 2.2, 2.3_
  - [x] 1.6 Make 1.2 pass; run the existing maze, fix and lantern specs and fix only what the focus change needs. Record in `docs/KIRO_USAGE.md` why the old keyboard test passed (it called `.focus()` directly)
    - _Requirements: 2.6, 2.7, 12.5_
  - [x] 1.7 Commit "P0 keyboard"

- [x] 2. Safe base: sync with steering, storage, flags, test setup
  - [x] 2.1 `render/motion.ts`: all tokens of the steering table, the `EASE` map, `createFlashGate`, `settleRegistry`, and a Phaser-free `reducedMotionStore` (OS setting plus stored toggle, live updates). `ui/useReducedMotion.ts` hook. `motion.test.ts` parses the steering "Game feel values" table and checks every name and value; a second test fails on a numeric duration literal (`duration:`, `delay:`, `setTimeout(`, `.animate(`) in `render/` and `ui/` outside `motion.ts`
    - _Requirements: 11.1, 11.2, 11.3, 10.1_
  - [x] 2.2 `ui/storage.ts` (try/catch, in-memory fallback) and `ui/plural.ts` with tests, including storage that throws
    - _Requirements: 3.3, 5.5_
  - [x] 2.3 `ui/copy.ts` from the steering tables (intro cards, coach marks, goal lines, tips) with `copy.test.ts`: every tip has a meaning and an "In the cloud" line, none is empty or over 200 characters, names agree with `game-design.md`
    - _Requirements: 5.1, 5.6_
  - [x] 2.4 Model-unchanged guard (can start now, grows later): `model-unchanged.test.ts` runs the fixed action script on each house through the Model, with the motion modules imported and `deriveEvents` called on deep-frozen state (stub it until task 10); path test that `model/` imports nothing from `render/` or `ui/` and that the feature's changes do not touch `packages/engine/src/` or model rule files
    - _Requirements: 1.1 to 1.5_
  - [x] 2.5 Playwright setup: `e2e/fixtures.ts` pre-sets the intro and coach storage keys; default project uses `reducedMotion: 'reduce'`; add the `motion` project (no reduced motion). Fix existing specs that wait for the replay auto-advance by using "Next step". Read-only test hook additions: `animating`, `reducedMotion`, `focus`, `intro`, `mark`
    - _Requirements: 12.1, 12.2, 12.5, 12.6_
  - [x] 2.6 Commit "feel base"

- [x] 3. P1: first-run intro and How to play
  - [x] 3.1 `ui/onboarding.ts` pure reducer (`open-intro`, `next`, `back`, `skip`, `finish`, `replay-tutorial`) and `markFor(state, facts)`; unit tests for order, skipping a mark whose moment passed, storage unavailable
    - _Requirements: 3.1 to 3.3, 4.2, 4.3_
  - [x] 3.2 `ui/Onboarding.tsx`: the three cards as a native dialog (Next, Back, Skip, Enter/Right/Left/Escape), opened on first maze view; "How to play" HUD button reopens it; the dialog also shows the glossary list of all tips and the "Replay tutorial" button; focus returns to the maze on close
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.6, 5.3_
  - [x] 3.3 Playwright `e2e/intro.spec.ts` (reduced motion): first run shows it, Skip hides it, a reload does not show it, How to play reopens it, Replay tutorial resets it, storage throwing still works (`addInitScript` overriding `localStorage`)
    - _Requirements: 3.3, 3.4, 12.1_
  - [x] 3.4 Commit "intro"

- [x] 4. P1: goal line, win card and "Now seal it"
  - [x] 4.1 `ui/seal.ts` pure `sealTarget(maze)` (lowest `fixCost`, most `closes`, `stepKey` order, among choke steps that close the top path) with `seal.test.ts` (ties, none, multi-step path, each house)
    - _Requirements: 7.4, 7.5_
  - [x] 4.2 `ui/GoalLine.tsx` and `ui/WinCard.tsx` (keeps `win-panel`, adds "You reached the data." and `seal-it`, or the fallback sentence); the button calls `onStartFix(stepKey(step))`; focus moves to the Fix tab and returns to the maze on leaving
    - _Requirements: 7.1, 7.4_
  - [x] 4.3 Playwright: win Manor with the keyboard, press "Now seal it", assert the Fix tab shows that choke point selected
    - _Requirements: 7.5, 12.1_
  - [x] 4.4 Commit "win to fix"

- [x] 5. P1: tips, plurals and plain wording
  - [x] 5.1 `ui/Tip.tsx` (hover, focus, tap, Escape, hoverable, `aria-describedby`, viewport placement); wrap every HUD item, button and tab, key ring, bridge and hidden-room counts, stealth and visibility lines, menace level, weight and par, the minimap and the lantern lines
    - _Requirements: 5.2, 5.3, 5.7_
  - [x] 5.2 `CanvasTip` fed by the scene's hover callback for rooms, corridors, badges; `MazeGame.screenPosition` exposed
    - _Requirements: 5.3, 6.1_
  - [x] 5.3 Plurals everywhere through `plural()` ("1 bridge", "1 room not shown", "closes 1 of 1 path" built from `closes` and `of`); `plural.test.ts` over every count label; remove truncation of HUD readouts at 1280x720 and 1024x768
    - _Requirements: 5.5, 6.5, 6.6_
  - [x] 5.4 Test that every HUD item and legend id has a tip with both lines; Playwright check of hover and focus tips
    - _Requirements: 5.6, 12.1_
  - [x] 5.5 Commit "tips and plurals"

- [x] 6. P1: readable rooms and labels
  - [x] 6.1 `render/labels.ts`: `fitText` and pure `layoutLabels` (priority ladder, "+N" chip with a tip); use it in `drawLink` and the room labels; `labels.test.ts` runs on all three houses in the default state and with fix, fog and replay overlays and asserts no overlapping boxes
    - _Requirements: 6.1, 6.3_
  - [x] 6.2 Type labels: `text` on a `surface` plate at 0.85 alpha, at least 11 px at the minimum fitted zoom; `contrast.test.ts` for every label and plate pair
    - _Requirements: 6.2_
  - [x] 6.3 Commit "labels"

- [x] 7. P1: reachable rooms, hover and the persistent effects layer
  - [x] 7.1 Scene change: a persistent effects layer; `clearDynamic()` uses `killTweensOf` per object instead of `tweens.killAll()`; the marker and the pooled sprites move to the layer. Test (scene-level or Playwright) that a snapshot during a tween does not leave the marker stranded
    - _Requirements: 8.1, 10.3_
  - [x] 7.2 Reachable rooms pulse (`REACHABLE_PULSE_MS`, static outline under reduced motion); pointer cursor and corridor highlight on hover without calling `redraw()`
    - _Requirements: 6.4_
  - [x] 7.3 Move the existing lantern flicker and glow literals to tokens
    - _Requirements: 11.1_
  - [x] 7.4 Commit "effects layer"

- [x] 8. P1: first Manor coach marks, Reduce motion toggle
  - [x] 8.1 `CoachMarks` (door, key ring, pumpkin, "Now seal it"): DOM anchors by `data-coach`, canvas anchors through `screenPosition`; pointer-events none except Skip; Manor only; the pumpkin mark waits until the pumpkin is revealed; completion stored; Playwright test (shows once, Skip, Replay tutorial, other houses show none)
    - _Requirements: 4.1 to 4.5_
  - [x] 8.2 "Reduce motion" toggle in the HUD (stored), wired to the store, the scene's `reducedMotion` and the replay timer
    - _Requirements: 10.1_
  - [x] 8.3 Commit "coach marks"

- [x] 9. CHECKPOINT 2 (stop): P0 + P1
  - [x] 9.1 `npm test`, `npm run lint` and the Playwright suites pass
  - [x] 9.2 With the Playwright MCP server, take screenshots: Intro, a tooltip, the focus ring, reachable-room pulse, labels not overlapping, a keyboard move after clicks, the win card with "Now seal it", a coach mark. Save under `docs/media/` and list them in the report
    - _Requirements: 12.4_
  - [x] 9.3 Report to the user and wait

- [x] 10. P2: events and director
  - [x] 10.1 `render/events.ts`: pure `deriveEvents(prev, next, action)` and the `MotionEvent` type (`moved`, `blocked`, `revealed`, `keyGranted`, `won`, `fixApplied`, `fixReset`, `replayStep`, `lanternLit`); `events.test.ts` for each transition on each house and that a blocked move gives `blocked` and no state change; connect it to the model-unchanged test
    - _Requirements: 1.2, 1.3_
  - [x] 10.2 `render/director.ts`: pooled emitters under `PARTICLE_CAP`, flash gate, settle registry; `MazeView` calls `settle()` on every key, click and HUD action and at the start of `setSnapshot`; `flash-gate.test.ts`
    - _Requirements: 10.2, 10.3, 10.4_
  - [x] 10.3 Commit "motion events"

- [x] 11. P2: movement, camera, blocked move, fog
  - [x] 11.1 Walk the corridor's route cells (`MOVE_TWEEN_MS`), camera follow (`CAMERA_FOLLOW_MS`), dust puff
    - _Requirements: 8.1, 8.2_
  - [x] 11.2 Blocked move shake and ward glow; fog fade-in and "?" fade-out
    - _Requirements: 8.3, 8.4_
  - [x] 11.3 Reduced motion path (instant or fade only); motion-project spec: keys pressed during a tween finish it and move on, final position equals the Model's, `animating` returns to 0
    - _Requirements: 8.5, 10.3, 12.2_
  - [x] 11.4 Commit "movement"

- [x] 12. P2: keys and menace
  - [x] 12.1 `ui/motion-dom.ts` (Web Animations helper registered with the settle registry); key pop and fly to the key ring with a ring bump
    - _Requirements: 9.1_
  - [x] 12.2 Cursed key: purple flash through the gate, small screen shake, toast text "Privilege escalation: a normal token became admin."; toast stack
    - _Requirements: 9.2, 9.9_
  - [x] 12.3 Menace level bar (tween, pulse at the engine's critical band)
    - _Requirements: 9.4_
  - [x] 12.4 Commit "keys and menace"

- [x] 13. P2: win
  - [x] 13.1 Pumpkin bounce, confetti burst, win card slide, score count-up (final value in text for screen readers), rating stamp
    - _Requirements: 9.3_
  - [x] 13.2 Commit "win animation"

- [x] 14. P2: watch the ghost and the lantern
  - [x] 14.1 Ghost sprite with bob and trail, corridors light in turn, translucent on not-logged steps
    - _Requirements: 9.5_
  - [x] 14.2 Lantern flicker, ignite with glow, "ALARM" pulse (two at most, gated); lantern strings unchanged
    - _Requirements: 9.8_
  - [x] 14.3 Commit "ghost and lantern"

- [x] 15. P2: red fog
  - [x] 15.1 Spread ring by ring with the red overlay and `BLAST_OPACITY`, hop labels pop in
    - _Requirements: 9.6_
  - [x] 15.2 Commit "red fog"

- [x] 16. P2: fix approved and reset
  - [x] 16.1 Ward drop onto each warded corridor, bars appear, trail dissolves, before/after numbers count down; reset reverses; end state equals the redraw
    - _Requirements: 9.7_
  - [x] 16.2 Commit "fix animation"

- [x] 17. P2: micro-interactions and loader
  - [x] 17.1 Hover and press states, panel and tab transitions (CSS variables set from `motion.ts`), the "Scanning…" loader (no minimum display time)
    - _Requirements: 9.9_
  - [x] 17.2 Commit "micro-interactions"

- [x] 18. P2: performance and visibility
  - [x] 18.1 Pause tweens, emitters and CSS loops when the tab is hidden; resume without a jump
    - _Requirements: 10.4_
  - [x] 18.2 `e2e/perf.spec.ts` (motion project): print median and p95 and attach as annotations; fail only when `HC_PERF_STRICT=1`; add `npm run perf` that sets it. Run it locally and report the numbers
    - _Requirements: 10.5, 12.2_
  - [x] 18.3 Commit "performance"

- [x] 19. CHECKPOINT 3 (stop): P2
  - [x] 19.1 `npm test`, `npm run lint`, the Playwright suites (both projects) pass; every effect checked under reduced motion
  - [x] 19.2 With the Playwright MCP server make a short GIF of a full Manor run (door, key, win, "Now seal it") and one of the Asylum fix and reset, small enough to commit under `docs/media/`; list them in `CREDITS.md` as original
    - _Requirements: 12.4, 11.5_
  - [x] 19.3 Report to the user with the perf numbers and wait
    - Recorded: `docs/media/manor-run.gif` (643 KB) and `docs/media/asylum-fix.gif` (1.1 MB). Frame times: `npm run perf` median 16.7 ms, p95 16.7 ms; inside the full parallel suite p95 was 33.3 ms (reported only).

- [x] 20. P3 (optional, `*`), scoped small by the user
  - [x]* 20.1 Ambient torch flicker, drifting fog and vignette inside the particle cap; off under reduced motion; paused when hidden; label contrast kept
    - _Requirements: 13.1, 13.3_
  - [x]* 20.2 CC0 or original sound effects, off by default, mute toggle, no autoplay, listed in `CREDITS.md`, unlisted-file test
    - _Requirements: 13.2, 11.5_

- [x] 21. Final check
  - [x] 21.1 Update `apps/web/src/game/CREDITS.md` and `docs/KIRO_USAGE.md` (what was built, how Kiro was used); run every suite once more; confirm no change under `packages/engine/src/` or model rules; leave unpushed and ask the user
    - _Requirements: 1.4, 11.5, 12.5_

After stop 3 (user decisions): the cursed-key toast stays 4 s (``TOAST_MS`` 4000), closes on click and is announced by a polite live region that is always in the page; the off-screen coach mark points from the canvas edge with an arrow; the sealed corridor stays visible through the fog; P2 stays one commit, every later task is its own commit. P3: torches, drifting fog and a vignette (a written Rule zero exception; ``VIGNETTE_ALPHA`` lowered from 0.55 to 0.45 because the contrast test failed at 0.55), and four CC0 Kenney sounds behind a "Sound" toggle (off by default, nothing downloaded before it is turned on). Final run: ``npm test`` (all workspaces), ``npm run lint``, 96 Playwright specs on the production build, ``npm run perf`` median 16.7 ms / p95 16.8 ms; a fresh ``manor-run.gif`` with the ambient layer; both GIFs in the README.