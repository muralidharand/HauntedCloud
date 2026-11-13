# Implementation Plan

Order: a spike that proves the three build risks (1), the engine additions the UI depends on (2), the app scaffold and tokens (3 to 4), the load pipeline (5), the UI pieces (6 to 10), end-to-end tests (11), deployment (12), and a final checkpoint (13). Requirement numbers refer to `requirements.md`; design sections to `design.md`. Commit after each top-level task. Nothing needs network access at run time. Use the Playwright MCP server while building tasks 6 to 10 to look at the real UI; the tests in task 11 are the permanent record.

Already done before these tasks (do not redo): `MAX_FILE_BYTES` (20 MB) in `limits.ts` and exported from the engine `index.ts`; colour tokens and node type styles in `game-design.md`; hop distance definition in `graph-model.md`; iac-parsers text updated for the 20 MB limit.

- [x] 1. Spike: prove the build risks before any UI work
  - [x] 1.1 Create the minimal `apps/web` (Next.js 16.4.6, React 19.3.1, TypeScript strict) with exact pinned versions, a page that imports `@hauntedcloud/engine` and one fixture JSON via a `@fixtures/*` path alias, and `transpilePackages: ['@hauntedcloud/engine']`
    - Check that `cytoscape` 3.35.0 ships its own types; add `@types/cytoscape` only if it does not
    - Set `turbopack.root` and `outputFileTracingRoot` to the repository root, and `experimental.externalDir` only if the build needs it
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.5_
  - [x] 1.2 Run `next build` and `next start`; confirm the page renders the fixture node count and that no Node-only module is bundled for the browser
    - If JSON outside `apps/web` cannot be bundled, stop and ask the user before using a generated gitignored copy (Requirement 2.5)
    - _Requirements: 1.4, 2.1, 2.5_
  - [x] 1.3 Add `@playwright/test` 1.65.0, a trivial test that imports `terraformPlanSource` and `buildGraph` from `@hauntedcloud/engine` and runs in Node under Playwright's TypeScript loader; confirm it passes
    - If Playwright cannot load the engine source, record the fallback in the design (precomputed counts written by a script that is tested against the engine) and tell the user
    - _Requirements: 11.2_
  - [x] 1.4 Look up the Vercel monorepo settings for a Next.js app in a workspace (root directory, install, build, output) in the Vercel documentation and note the exact `vercel.json` keys to use in task 12
    - _Requirements: 12.1_
  - [x] 1.5 Record the spike result in a short comment block at the top of `apps/web/next.config.ts` (what was needed and why); delete the throwaway page content but keep the working config

- [x] 2. Engine: `listEntryPoints`, `listCrownJewels`, `hopDistances`
  - [x] 2.1 Create `packages/engine/src/analysis/basics.ts` per the design signatures; import `INTERNET_ID`, `compareStrings` and `CROWN_JEWEL_THRESHOLD` (no literal 0.7); no Node-only API
    - Follow `graph-model.md` exactly: an entry point is any node with an incoming edge from `internet` of any kind; a crown jewel is a `data`/`secret` node at or above the threshold or a pinned existing node; hop distance is the fewest-edge BFS distance over all edges, unreachable nodes absent
    - _Requirements: 10.2, 10.3_
  - [x] 2.2 Export the three functions from `packages/engine/src/index.ts`
    - _Requirements: 10.2, 1.3_
  - [x] 2.3 Unit tests in `packages/engine/test/analysis/basics.test.ts`: small hand-built graphs (internet only; two entry kinds; node reachable by two routes; unreachable node; pinned non-data node; unknown pin ignored; custom `from`; unknown `from` gives an empty map)
    - _Requirements: 10.4_
  - [x] 2.4 Property tests (fast-check) for the six properties in the design: entry points have an incoming internet edge and every such node is listed; `internet` has distance 0; each distance d >= 1 has an in-edge from distance d - 1 and no edge shortcuts; reachable if and only if a distance exists; crown jewel rule; determinism under shuffled node and edge order
    - _Requirements: 10.4_
  - [x] 2.5 House test: parse each `plan.json` with the public parser, `buildGraph`, and require `listEntryPoints` equal to `expected.json` `entryPoints[].node`, `listCrownJewels` equal to `crownJewels`, and every entry point at hop distance 1
    - _Requirements: 10.4, 2.1_
  - [x] 2.6 Mutation check: break each rule once (ignore edge kind, use `>` instead of `>=`, follow edges backwards, skip pins) and confirm a test fails; revert
  - [x] 2.7 Run `npm run test:engine` and `npm run lint` for the engine; all existing tests still pass

- [x] 3. App scaffold and tokens
  - [x] 3.1 Turn the spike into the real project: `apps/web/package.json` (name `@hauntedcloud/web`, scripts `dev`, `build`, `start`, `lint`, `test`, `test:e2e`), strict `tsconfig.json`, ESLint with `eslint-config-next` and `react/no-danger` as an error, Tailwind 4 via `@tailwindcss/postcss`
    - _Requirements: 1.1, 1.5, 3.8_
  - [x] 3.2 Create `src/analyst/tokens.ts` with the `colors` and `nodeTypeStyles` objects equal to the tables in `game-design.md`; `tailwind.config.ts` maps them into `theme.extend.colors`; `globals.css` imports Tailwind and loads the config with `@config`
    - _Requirements: 9.1_
  - [x] 3.3 `globals.css`: dark `color-scheme`, global focus ring (`accent`), reduced-motion rule disabling transitions and animations
    - _Requirements: 9.5, 9.7_
  - [x] 3.4 Root `package.json`: add `build` (web build) and `test:e2e` forwarding to `apps/web`; confirm `npm run dev` starts the app and `npm run lint` type-checks and lints `apps/web`
    - _Requirements: 1.5_
  - [x] 3.5 `app/layout.tsx` (lang `en`, dark body, title, no analytics or external fonts or network requests) and `app/page.tsx` rendering the client `AnalystApp` stub
    - _Requirements: 1.4, 1.6_

- [x] 4. Token tests
  - [x] 4.1 Vitest set-up for `apps/web` (`jsdom` only where a component test needs it)
  - [x] 4.2 Test that parses the "Color tokens" and "Node type styles" tables in `.kiro/steering/game-design.md` and asserts `tokens.ts` equals them exactly
    - _Requirements: 9.1_
  - [x] 4.3 Contrast test (WCAG 2.2 relative luminance): `text` on `background`, `surface` and `surface-raised` >= 4.5; `text-muted` on `background` and `surface` >= 4.5; `accent`, `critical`, `crown-jewel` and each node fill against `background` >= 3; list any failing pair in the test output. If a pair fails, report it to the user and propose a steering change rather than changing a token silently
    - _Requirements: 9.3_

- [x] 5. Load pipeline
  - [x] 5.1 `src/analyst/houses.ts`: import the three `plan.json` files through `@fixtures/*`; export `HOUSES` with id, difficulty, plan
    - _Requirements: 2.1, 2.2, 2.5, 12.4_
  - [x] 5.2 `src/analyst/load.ts`: `loadPlan(label, content)` per the design: `terraformPlanSource.load`, `scan` in try/catch, the three engine functions, `UiDiagnostic` mapping (`severity` defaults to `error`, `line` 0 dropped, `MISSING_TARGET` kept with address), `ok:false` rules, never throws, does not retain the raw plan
    - _Requirements: 2.4, 3.2, 3.5, 3.6, 6.2, 7.1, 7.3, 10.1, 10.2_
  - [x] 5.3 `src/analyst/text.ts`: `displayText(value)` returns a plain string, never renders objects, maps the `{redacted:true}` shape or the text `redacted` sentinel to `[redacted]`
    - _Requirements: 5.5, 5.6, 3.8_
  - [x] 5.4 `src/analyst/read-upload.ts`: reject a file with `size > MAX_FILE_BYTES` before reading (diagnostic names the limit in MB, imported constant only), read with `file.text()`, map read failures to a diagnostic
    - _Requirements: 3.1, 3.3, 3.4_
  - [x] 5.5 Tests: each house gives `ok:true` with counts equal to `scan` on the same resources and equal to `expected.json` entry points and crown jewels; invalid JSON, non-plan object, empty string, `null`, a plan with two files' duplicate address and an oversized-by-count input give `ok:false` or a session, never a throw; fast-check property: `loadPlan` never throws for arbitrary strings and JSON values; no diagnostic message contains a redacted fixture value (use the asylum database password)
    - _Requirements: 3.5, 3.6, 5.6, 7.7, 10.1_
  - [x] 5.6 Static check test: no file under `apps/web/src` imports from `@hauntedcloud/engine/` deep paths or `node:` modules, and none uses `dangerouslySetInnerHTML`, `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie`
    - _Requirements: 1.3, 3.3, 3.8_

- [x] 6. App state, top bar and summary strip
  - [x] 6.1 `state.ts`: reducer and types (`session`, `selection`, `tab`, `drawerOpen`, `failure`, `busy`); actions `load-ok`, `load-failed`, `select`, `clear-selection`, `set-tab`, `set-drawer`, `set-busy`; unit tests for each transition (load-ok clears selection and failure; load-failed keeps the session and opens the drawer; selecting a node switches to the details tab)
    - _Requirements: 2.4, 3.5, 3.6, 5.8_
  - [x] 6.2 `AnalystApp.tsx`: initial state is `manor` loaded without user action; `loadHouse(id)` and `loadUpload(file)` handlers run `loadPlan` after a paint (shows "Scanning...") and dispatch
    - _Requirements: 2.3, 2.4, 3.2_
  - [x] 6.3 `TopBar.tsx`: labelled house `<select>` ("manor (easy)" ...), upload as a visible `<label>` with a visually hidden `<input type="file" accept=".json,application/json">`, source label as text; wraps on narrow screens
    - _Requirements: 2.2, 3.1, 3.7, 9.5, 9.9_
  - [x] 6.4 `SummaryStrip.tsx`: source label, nodes (`meta.nodeCount`), edges (`meta.edgeCount`), entry points, crown jewels, and the diagnostics button ("N errors, M warnings"); `data-testid` on each count
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_
  - [x] 6.5 Component tests (Testing Library with jsdom): picker lists three houses; counts render from a session; the diagnostics button shows counts by severity
    - _Requirements: 2.2, 6.1, 6.4_

- [x] 7. Graph view
  - [x] 7.1 `graph-elements.ts`: `ScanSession` to Cytoscape elements (data only): ring from `hops` or `maxRing + 1` for absent nodes, `isEntry`, `isJewel`, `conditional`, edge id = engine `edgeKey`; unit tests that element counts equal graph counts, nothing is dropped, rings and flags are as expected, and `internet` has ring 0
    - _Requirements: 4.1, 4.3, 4.4, 10.1_
  - [x] 7.2 `graph-style.ts`: stylesheet from `tokens.ts` per the design (fill and shape by type, crown jewel gold fill, entry point 3 px `critical` outline, conditional edges dashed, edge label only on hover or selection, selection underlay in `accent`); unit test that every node type has a style and no hex literal appears in the file
    - _Requirements: 4.5, 4.7, 4.8, 9.1_
  - [x] 7.3 `GraphView.tsx`: dynamic Cytoscape import in a client effect, `concentric` layout (`maxRing + 1 - ring`, `levelWidth: () => 1`, `avoidOverlap`, `animate` off when `prefers-reduced-motion`), batch element replacement, tap to select, background tap to clear, edge hover class, selection sync with `state.selection` without feedback loops, destroy on unmount
    - _Requirements: 4.2, 4.9, 9.7_
  - [x] 7.4 Zoom in, zoom out and fit buttons (44 px targets, labelled); legend component (swatch plus shape name per type, crown jewel, entry point outline, dashed conditional edge) reading `tokens.ts`; empty-state overlay when only `internet` exists
    - _Requirements: 4.9, 4.10, 4.12, 9.10_
  - [x] 7.5 Accessibility: container `role="img"`, `aria-label`, `aria-describedby` to a visually hidden text summary (counts and selection); `data-node-count` and `data-edge-count` set from the live Cytoscape instance after layout
    - _Requirements: 9.6, 11.2_
  - [x] 7.6 Test hook: `window.__hcTest` (`renderedPosition(nodeId)`, `nodeIds()`) created only when `NEXT_PUBLIC_E2E === '1'`; a unit test or build check confirms the code path is guarded so a normal build has no hook
    - _Requirements: 11.3_
  - [x] 7.7 Error boundary around `GraphView` ("graph could not be drawn", node list still usable)
  - [x] 7.8 Use the Playwright MCP server to open each house and check: `internet` at the centre, entry points in the first ring, red outlines, gold crown jewels, dashed conditional edges, readable labels, edge kind on hover; fix any visual defect found

- [x] 8. Node list, inspector and placeholders
  - [x] 8.1 `NodeList.tsx`: all nodes sorted by ring then name, search (name and id), type filter, rows as buttons with name, type, "entry point" and "crown jewel" text badges and ring; selecting dispatches `select`
    - _Requirements: 9.4, 4.6_
  - [x] 8.2 `NodeDetails.tsx`: id, name, type, subtype, sorted tags, sensitivity, exposure, findings, source ("line unknown" for 0), badges, incoming and outgoing edge buttons
    - _Requirements: 5.1, 5.3, 5.4_
  - [x] 8.3 `EdgeDetails.tsx`: from and to as name plus id (buttons that select the node), kind, weight, confidence, technique, logged (yes, no, unknown), evidence file, line and statement in a wrapping `<pre>`; all strings via `displayText`
    - _Requirements: 5.2, 5.5, 5.6_
  - [x] 8.4 `Inspector.tsx`: tab list (Details, Attack paths, Blast radius) with arrow-key navigation, close button that clears the selection, hint when nothing is selected
    - _Requirements: 5.7, 5.8, 8.1, 9.5_
  - [x] 8.5 `AttackPathsPanel.tsx` and `BlastRadiusPanel.tsx`: typed props `{ session, selection }`, short text naming the owning spec, no sample data
    - _Requirements: 8.1, 8.2, 8.3, 8.4_
  - [x] 8.6 Component tests: node and edge details show every required field; a redacted-looking string renders as `[redacted]`; a name containing `<img onerror=...>` renders as text; placeholders contain no data; Enter on a node row selects it
    - _Requirements: 3.8, 5.1, 5.2, 5.6, 8.2_

- [x] 9. Diagnostics drawer
  - [x] 9.1 `DiagnosticsDrawer.tsx` on a native `<dialog>` with `showModal()`: errors and warnings (engine order, file and line when present), `failure` list labelled with the rejected file name, skipped types (unsupported with counts, context-only with counts), build warnings with address, empty-state text
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7_
  - [x] 9.2 Open from the summary button; `Escape` closes; focus returns to the opener; opens automatically on a failed load
    - _Requirements: 7.5, 7.6_
  - [x] 9.3 Component tests for each section and the empty state; check the dialog closes on Escape and the opener regains focus
    - _Requirements: 7.4, 7.5_

- [x] 10. Layout, responsiveness and accessibility pass
  - [x] 10.1 Page layout: header, summary region, `main` with node list, graph and `aside` inspector at >= 1280 px; below that the graph fills the width and Nodes and Inspector open as bottom-sheet dialogs (44 px buttons, close buttons, selecting a node opens the Inspector sheet); `useMediaQuery` after mount with the narrow layout as the first render
    - _Requirements: 9.8, 9.9, 9.10_
  - [x] 10.2 Landmarks and names: `header`, `main`, `aside`, named regions; every control has an accessible name; Tab order follows the visual order
    - _Requirements: 9.5_
  - [x] 10.3 Use the Playwright MCP server at 1440 x 900, 1024 x 768 and 390 x 844: no horizontal scroll, sheets open and close, text readable, touch targets >= 44 px, keyboard-only walk through picker, upload, summary, node list, details; fix defects found
    - _Requirements: 9.4, 9.5, 9.8, 9.9, 9.10_
  - [x] 10.4 Check there is no Halloween wording anywhere in `apps/web/src/analyst` (test greps for the theme-mapping terms: haunted, ghost, pumpkin, fog, cursed, crypt, zombie, coffin, garlic, lantern, wraith)
    - _Requirements: 9.2_

- [x] 11. Playwright smoke tests
  - [x] 11.1 `apps/web/playwright.config.ts`: `webServer` runs `next build` with `NEXT_PUBLIC_E2E=1` then `next start` on a fixed port; Chromium only (add others later); script `test:e2e`
    - _Requirements: 11.1, 11.8_
  - [x] 11.2 Test: for each house, select it and assert the graph container `data-node-count` and the summary strip node count equal the oracle (`terraformPlanSource.load` then `buildGraph` strict, run in the test process on the same `plan.json`)
    - _Requirements: 11.2_
  - [x] 11.3 Test: select a node from the node list and tap a node on the canvas using `__hcTest.renderedPosition`; the Inspector shows its name and type
    - _Requirements: 11.3_
  - [x] 11.4 Test: upload invalid JSON, then a JSON object that is not a plan; the drawer shows an error, the previous graph is still shown, and loading another house afterwards works
    - _Requirements: 11.4, 3.5_
  - [x] 11.5 Test: upload a copy of the asylum plan; the sensitive `EXAMPLE-` value does not appear in `document.body.innerText`, in any attribute or in the page HTML; and an oversized file (generated by the test, over `MAX_FILE_BYTES`) is refused with a diagnostic
    - _Requirements: 11.5, 3.4, 5.6_
  - [x] 11.6 Test: loading a house causes no request to an origin other than the local server, and no console errors
    - _Requirements: 11.6, 1.4, 12.2_
  - [x] 11.7 Test at 390 x 844: no horizontal scroll; selecting a node opens a closable Inspector sheet; Escape closes it
    - _Requirements: 11.7, 9.9_
  - [x] 11.8 Test: keyboard only: Tab reaches picker, upload, diagnostics button and node list; Enter on a row opens its details
    - _Requirements: 9.5_
  - [x] 11.9 Test: a generated 500-resource plan (written by a helper to a temp file, not committed) loads and renders in under 3 seconds
    - _Requirements: 4.11_
  - [x] 11.10 Test against a production build without `NEXT_PUBLIC_E2E`: `window.__hcTest` is undefined
    - _Requirements: 11.3, 12.2_
  - [x] 11.11 Mutation check: temporarily break the node count (hide one node), the redaction path (render a raw attribute) and the error handling (rethrow) and confirm the matching test fails; revert

- [x] 12. Deployment and documentation
  - [x] 12.1 `apps/web/vercel.json` using the keys found in task 1.4; no environment variables, no API routes, no `output: 'export'`
    - _Requirements: 12.1, 12.2_
  - [x] 12.2 `README.md`: what the project is, run locally, tests (`npm test`, `npm run test:e2e`), production build, deploying to Vercel (import, root directory, install and build commands, redeploy), note that Amplify can use the same build output but is not configured
    - _Requirements: 12.3, 12.5_
  - [x] 12.3 Check the build fails when a house `plan.json` is missing (temporarily rename one, expect a compile error, restore it); confirm `scripts/secret-scan.mjs` passes on the repository including `apps/web`
    - _Requirements: 12.4, 12.6_
  - [x] 12.4 Update `docs/KIRO_USAGE.md` with 3 to 5 lines on what worked or was corrected in this spec (steering-first tokens, engine functions added instead of UI logic, Playwright MCP use)

- [x] 13. Checkpoint
  - [x] 13.1 Run `npm run lint`, `npm test`, `npm run test:e2e`, `npm run build`; all pass
  - [x] 13.2 Re-read the requirements and verify each acceptance criterion against the running app (with Playwright MCP) and the tests; list any criterion that is not covered or not verifiable (for example manual assistive technology testing) in the final summary
  - [x] 13.3 Confirm the demo path: open the app, pick `asylum`, see entry points, crown jewels and the graph in under 30 seconds, with no setup

