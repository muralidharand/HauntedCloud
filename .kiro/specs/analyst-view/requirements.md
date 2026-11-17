# Requirements Document

## Introduction

The `analyst-view` feature is the first slice of `apps/web`: the plain "lights on" view of a scanned cloud. It loads one of the three built-in haunted houses (or a user's own Terraform `plan.json`), runs the engine in the browser, and shows the security graph with Cytoscape.js, a details panel, a summary strip and a diagnostics drawer. Its purpose is to let every engine feature be checked visually as it lands. It is permanent product code: the later `app-shell` spec builds on it rather than replacing it.

Scope: the `apps/web` Next.js project (App Router, TypeScript strict, Tailwind), the in-browser load pipeline (plan JSON -> `terraformPlanSource` -> `scan`), the graph view, node and edge details, the summary strip, the diagnostics drawer, placeholder panels for "Attack paths" and "Blast radius", the Playwright smoke tests, and a Vercel deploy config with README instructions.

Non-goals: the maze game and any Halloween naming (this view uses plain security terms), attack paths, blast radius, choke points, rules and remediation (their specs fill the placeholder panels), HCL / CloudFormation / IAM JSON upload (parsers for them are deferred), Bedrock narration, any server code or network call, and any write to a cloud account.

Constraints: follow `.kiro/steering/tech.md` (engine runs in the browser with the same code as Node, offline-first, no login), `.kiro/steering/structure.md` (`apps/*` import the engine only through `@hauntedcloud/engine`; analyst code lives in `apps/web/src/analyst/`; Halloween names only in `apps/web/src/game/theme.ts`), `.kiro/steering/safety.md` (uploads processed in memory and never stored) and `.kiro/steering/graph-model.md` (node types, edge kinds, field names). The UI never computes security results; it only displays engine output.

## Glossary

- **Analyst View**: the page this spec delivers, the "lights on" mode.
- **House**: one of `manor`, `asylum`, `possessed-lab` (see the `haunted-houses` spec). Its `plan.json` is bundled at build time.
- **Scan Session**: the in-memory state for one loaded plan: the `ScanResult`, the parser Diagnostics, the `skipped` summary, and the source label (house name or uploaded file name).
- **Diagnostic**: a `SourceError` from the parser (`message`, optional `file`, `line`, `severity` `error` | `warning`) or a `BuildWarning` from `scan` (`MISSING_TARGET`).
- **Skipped Summary**: the `skipped` result of `terraformPlanSource.load` (`unsupported` and `context` resource types with counts).
- **Entry Point**: a node with an incoming edge from `internet`, of any kind (`graph-model.md`).
- **Crown Jewel**: a `data` or `secret` node with sensitivity at or above `CROWN_JEWEL_THRESHOLD`, or a pinned node (`graph-model.md`).
- **Detail Panel**: the side panel that shows the selected node or edge.
- **Redacted Value**: a plan value flagged sensitive; the engine replaces it by `{ redacted: true }` and it never appears in evidence.
- **Engine Output**: anything returned by `@hauntedcloud/engine` (graph, meta, Diagnostics, skipped summary, constants).

## Requirements

### Requirement 1: Web app project and engine integration

**User Story:** As a developer, I want a Next.js app that runs the engine in the browser, so that every engine change can be seen without a server.

#### Acceptance Criteria

1. THE repository SHALL contain `apps/web`, an npm workspace using Next.js (App Router), TypeScript with `strict: true`, Tailwind CSS and Cytoscape.js, with exact pinned dependency versions.
2. THE Next.js configuration SHALL transpile the workspace package `@hauntedcloud/engine` so its TypeScript source is compiled by the app build.
3. THE `apps/web` code SHALL import the engine only from `@hauntedcloud/engine` and SHALL NOT import deep paths or any `fs`, `child_process` or other Node-only API.
4. THE Analyst View SHALL run the full pipeline (parse, build, scan) in the browser, SHALL make no network request after the page assets are loaded, and SHALL require no login.
5. WHEN the root script `npm run dev` runs, THE system SHALL start the web app, and `npm run lint` SHALL type-check and lint `apps/web`.
6. THE page SHALL be served at `/` and SHALL show the Analyst View directly (the landing page belongs to `app-shell`).
7. THE Analyst View code SHALL live in `apps/web/src/analyst/`, with no code in `apps/web/src/game/` in this spec.

### Requirement 2: Built-in houses

**User Story:** As a judge, I want to pick a sample cloud and see it immediately, so that I can evaluate the product with no setup.

#### Acceptance Criteria

1. THE app SHALL bundle `fixtures/haunted-houses/{manor,asylum,possessed-lab}/plan.json` at build time, so the three Houses load offline on the deployed site.
2. THE top bar SHALL contain a picker listing the three Houses by their plain names (`manor`, `asylum`, `possessed-lab`) and their difficulty (`easy`, `medium`, `hard`).
3. (Superseded by the maze-game spec, Requirement 16: the first screen is the house picker and no House is loaded until the user picks one.)
4. WHEN the user selects a House, THE Analyst View SHALL replace the Scan Session, clear the selection and close the Detail Panel.
5. THE House files SHALL be read from `fixtures/` at build time and SHALL NOT be copied into `apps/web`.

### Requirement 3: Upload of a user plan

**User Story:** As a cloud engineer, I want to open my own plan JSON, so that I can see my own cloud as a graph without sending it anywhere.

#### Acceptance Criteria

1. THE top bar SHALL contain an upload control (a labelled file input) that accepts a single `.json` file.
2. WHEN a file is chosen, THE Analyst View SHALL read it in the browser, parse it with `terraformPlanSource`, build the graph with `scan`, and show the result.
3. THE system SHALL process the uploaded content in memory only and SHALL NOT store it in `localStorage`, `sessionStorage`, `IndexedDB`, cookies, a URL, or any server (`safety.md`).
4. IF the file is larger than `MAX_FILE_BYTES` (exported by the engine, 20 MB), THEN THE Analyst View SHALL refuse it before reading it, show a Diagnostic naming the limit, and keep the previous Scan Session. THE UI SHALL read the constant from the engine and SHALL NOT define a limit of its own.
5. IF the file is not valid JSON, is not a Terraform plan, or makes the engine report errors with no resources, THEN THE Analyst View SHALL show the Diagnostics in the drawer, open the drawer, and SHALL NOT crash or show a blank page.
6. IF the engine throws (for example `GraphBuildError` from a duplicate address), THEN THE Analyst View SHALL catch it and show it as a Diagnostic with the error code and message, and SHALL keep the previous Scan Session.
7. WHEN an upload is accepted, THE top bar SHALL show the uploaded file name as the source label, rendered as text.
8. THE Analyst View SHALL treat the file name, resource names, tags and all other plan-derived strings as untrusted and SHALL render them as text only (no HTML injection, no `dangerouslySetInnerHTML`).

### Requirement 4: Graph view

**User Story:** As an analyst, I want to see the graph laid out around the internet, so that I can tell at a glance what is exposed and what is valuable.

#### Acceptance Criteria

1. THE graph view SHALL render every node and every edge of `ScanResult.graph` with Cytoscape.js, with no node or edge added, hidden or merged by the UI.
2. THE layout SHALL be concentric by hop distance from the `internet` node: `internet` at the centre, nodes one hop away (the Entry Points) in the first ring, and each next ring one hop further out. Crown Jewels sit on the ring of their own hop distance, which is usually the outermost; the UI SHALL NOT move them to force it.
3. WHERE a node is not reachable from `internet`, THE layout SHALL place it in a separate outermost "unreachable" ring so it is still visible and selectable.
4. THE ring a node belongs to SHALL be its `hopDistances` value from the engine (Requirement 10), and the UI SHALL NOT compute it.
5. THE node fill colour SHALL depend on node `type` (one distinct colour per type in `graph-model.md`), with Crown Jewels in gold, and Entry Points SHALL have a red outline.
6. THE colour, outline and edge style SHALL NOT be the only carrier of information: the Detail Panel and a node list (Requirement 9.4) SHALL state type, entry-point status and crown-jewel status in text.
7. THE edges with `confidence: 'conditional'` SHALL be drawn dashed, and `certain` edges solid.
8. EACH node SHALL be labelled with its `name`. EACH edge SHALL show its `kind` when hovered or focused, and not otherwise.
9. THE view SHALL support zoom, pan, fit-to-screen, and clicking a node or edge to select it. THE selected element SHALL be visibly highlighted.
10. THE graph view SHALL provide a legend of node colours, the crown-jewel colour, the entry-point outline and the dashed-edge meaning.
11. A graph with 500 resources SHALL render and be interactive within 3 seconds of the scan finishing on a laptop-class machine.
12. WHEN the Scan Session has zero nodes besides `internet`, THE graph view SHALL show an explicit "no resources found" message instead of an empty canvas.

### Requirement 5: Detail panel

**User Story:** As an analyst, I want to inspect any node or edge, so that I can check what the engine found and why.

#### Acceptance Criteria

1. WHEN the user selects a node, THE Detail Panel SHALL show: `id`, `name`, `type`, `subtype`, `tags` (key and value, sorted by key), `sensitivity`, `exposure`, `findings`, and `source` (`file` and `line`; a `line` of `0` SHALL be shown as "line unknown").
2. WHEN the user selects an edge, THE Detail Panel SHALL show: `from` and `to` (as readable names with ids), `kind`, `weight`, `confidence`, `technique`, `logged` (`yes`, `no` or `unknown`), and `evidence` (`file`, `line`, `statement`).
3. THE Detail Panel SHALL show an Entry Point badge and a Crown Jewel badge in text where they apply to the selected node.
4. FOR a selected node, THE Detail Panel SHALL list its incoming and outgoing edges, each selectable.
5. THE Detail Panel SHALL render `evidence.statement`, tags and findings exactly as supplied by Engine Output, as plain text.
6. THE UI SHALL NOT show a Redacted Value anywhere. THE UI SHALL read only Engine Output, never the raw plan, so a sensitive plan value cannot reach the DOM, and IF an Engine Output string equals the redaction sentinel text, THEN THE UI SHALL show it as `[redacted]`.
7. WHEN nothing is selected, THE Detail Panel SHALL show a short hint on how to select.
8. THE Detail Panel SHALL be closable, and closing it SHALL clear the selection.

### Requirement 6: Summary strip

**User Story:** As an analyst, I want headline numbers for the loaded cloud, so that I can compare a scan with the engine's output at a glance.

#### Acceptance Criteria

1. THE summary strip SHALL show the source label and four counts: nodes, edges, Entry Points and Crown Jewels.
2. THE node and edge counts SHALL equal `ScanResult.meta.nodeCount` and `ScanResult.meta.edgeCount`, and SHALL include the `internet` node.
3. THE Entry Point count and Crown Jewel count SHALL come from Engine Output (see Requirement 10), and SHALL equal the number of nodes the graph view marks as Entry Points and Crown Jewels.
4. THE summary strip SHALL show the number of Diagnostics by severity, as a control that opens the diagnostics drawer.
5. THE summary strip SHALL update whenever the Scan Session changes.

### Requirement 7: Diagnostics drawer

**User Story:** As an analyst, I want to see everything the parser complained about, so that I know how much to trust the graph.

#### Acceptance Criteria

1. THE diagnostics drawer SHALL list every Diagnostic with its severity (`error` or `warning`), message, and `file` and `line` when present, ordered as returned by the engine.
2. THE drawer SHALL show the Skipped Summary: unsupported resource types with counts (these are warnings), and context-only types with counts (informational).
3. THE drawer SHALL list `ScanResult.meta.warnings` (`MISSING_TARGET`) with the declaring resource address.
4. WHEN there are no Diagnostics and nothing skipped, THE drawer SHALL say so.
5. THE drawer SHALL be opened and closed by a button and by the summary strip control, SHALL be closable with the `Escape` key, and SHALL return focus to the control that opened it.
6. WHEN an upload fails (Requirement 3.5 and 3.6), THE drawer SHALL open automatically.
7. THE Diagnostics SHALL never contain a Redacted Value (the engine guarantees this; the UI SHALL add no raw plan content).

### Requirement 8: Placeholder panels

**User Story:** As a maintainer, I want stable places for the next analyses, so that later specs only fill them in.

#### Acceptance Criteria

1. THE Analyst View SHALL contain two panels titled "Attack paths" and "Blast radius", reachable by keyboard.
2. EACH panel SHALL show a short text saying which spec will provide it, and SHALL NOT show invented or sample data.
3. THE panels SHALL be implemented as components with a typed props contract that accepts the `ScanResult` and the current selection, so a later spec replaces the body only.
4. WHEN a later `ScanResult` carries analysis fields, THE panels SHALL NOT need layout changes (the fields are optional and `passthrough` on `ScanResult`).

### Requirement 9: Appearance, accessibility and responsiveness

**User Story:** As any user, I want a readable dark interface that works on a laptop and a phone, so that I can use it anywhere.

#### Acceptance Criteria

1. THE Analyst View SHALL be dark mode only, with the purple accent, using exactly the colour tokens in the "Color tokens" table of `.kiro/steering/game-design.md` (the single source), exposed as Tailwind theme tokens. No component SHALL hard-code a colour value, and the Cytoscape styles SHALL read the same tokens.
2. THE Analyst View SHALL use plain security terms only (`entry point`, `attack path`, `blast radius`, `crown jewel`). It SHALL contain no Halloween names.
3. THE text and UI-component contrast SHALL meet WCAG 2.2 AA ratios (4.5:1 text, 3:1 large text and controls) for the colours defined in the tokens.
4. THE Analyst View SHALL offer a keyboard-accessible node list (a searchable list of every node, grouped or filtered by type) that selects a node and opens the Detail Panel, so every node and edge can be reached without a pointer.
5. EVERY interactive control SHALL be reachable by `Tab`, operable with `Enter` or `Space`, have a visible focus indicator, and have an accessible name. THE drawer and panels SHALL use correct landmark or dialog roles.
6. THE graph canvas SHALL have an accessible name and a text summary (counts and what is selected) available to assistive technology.
7. THE Analyst View SHALL respect `prefers-reduced-motion` by disabling layout and zoom animations.
8. AT a viewport width of 1280 px or more, THE layout SHALL show the graph and the Detail Panel side by side.
9. AT a viewport width of 390 px, THE layout SHALL be usable: no horizontal page scroll, the top bar controls wrap or collapse, the graph fills the width, and the Detail Panel and drawer open as bottom sheets that can be closed.
10. THE touch targets SHALL be at least 44 by 44 CSS pixels at phone width.
11. THE page SHALL NOT claim full WCAG conformance; manual testing with assistive technologies remains a separate step.

### Requirement 10: The UI displays engine output and never computes security results

**User Story:** As a reviewer, I want one source of truth for every security fact, so that the view can never disagree with the engine.

#### Acceptance Criteria

1. THE UI SHALL NOT decide whether an edge, entry point, crown jewel, path or finding exists, and SHALL NOT compute sensitivity, exposure, weight, confidence, risk, hop distance or counts of security objects itself.
2. THE Entry Point set, the Crown Jewel set and each node's hop distance from `internet` SHALL be produced by the engine functions `listEntryPoints(graph)`, `listCrownJewels(graph, pins)` and `hopDistances(graph)` and shown as returned. The UI SHALL NOT duplicate the definitions in `graph-model.md` or the constant `CROWN_JEWEL_THRESHOLD`.
3. THE first task of this spec SHALL add these three functions to `packages/engine/src/analysis/basics.ts`, exported through the engine `index.ts`, following `graph-model.md` exactly (hop distance is defined there). THE later `attack-paths` and `blast-radius` specs SHALL reuse them and not redefine them.
4. THE engine functions SHALL have unit tests and property tests: every entry point has an incoming edge from `internet`; `hopDistances(graph)` gives `internet` the distance 0; every other reported distance equals the BFS distance (each reported node has an in-edge from a node at distance one less, and no edge shortens it); unreachable nodes have no distance; every crown jewel is a `data` or `secret` node at or above `CROWN_JEWEL_THRESHOLD` or a pinned node; the results are deterministic and sorted by node id.
4. THE UI MAY compute presentation-only values (sorting, filtering, grouping, formatting, colour choice, layout positions from supplied ring numbers) and SHALL keep them in `apps/web/src/analyst/`.
5. THE UI SHALL NOT call any LLM or AI service.

### Requirement 11: Playwright smoke tests

**User Story:** As a maintainer, I want automated UI checks, so that a regression in the first screen is caught before it ships.

#### Acceptance Criteria

1. THE repository SHALL contain Playwright tests for `apps/web`, run by a documented script and included in the root `npm test` command or a clearly named companion script.
2. FOR EACH of the three Houses, THE test SHALL load it and assert that the node count shown in the summary strip equals the node count of `buildGraph` called by the test on the same `plan.json` through the engine, and that the graph view contains the same number of nodes.
3. THE test SHALL click a node (or select it from the node list) and assert that the Detail Panel opens with that node's name and type.
4. THE test SHALL upload a malformed file (invalid JSON, and a JSON object that is not a plan) and assert that the diagnostics drawer shows an error, the page did not crash, and a House can still be loaded afterwards.
5. THE test SHALL upload a valid plan that contains a sensitive value (a fixture value flagged in `sensitive_values`) and assert that the value does not appear anywhere in the page text.
6. THE test SHALL assert there are no network requests to a third-party origin during a House load, and no console errors.
7. THE test SHALL check the phone width (390 px): no horizontal scroll, and the Detail Panel opens as a closable sheet.
8. THE tests SHALL run against the production build served locally, with no network access to external services.
9. THE spec work SHALL use the Playwright MCP server to explore and verify the UI while building; the tests are the permanent record.

### Requirement 12: Deployment

**User Story:** As a judge, I want a live URL that works with no setup, so that I can try the product in one click.

#### Acceptance Criteria

1. THE repository SHALL contain a deploy configuration for Vercel (`vercel.json`, or documented project settings) that builds `apps/web` from the monorepo with a normal Next.js build, with no server routes, no API routes and no `output: 'export'`, so the output is static and edge-friendly.
2. THE deployed site SHALL load all three Houses with no environment variables, no backend, no login and no network call to any service other than the site itself.
3. THE `README.md` SHALL document: local run (`npm install`, `npm run dev`), the production build, the test commands, the Vercel settings (root directory, install and build commands, output), and how to redeploy.
4. THE build SHALL fail if a House `plan.json` is missing from `fixtures/`, so the deployed site cannot silently lose a House.
5. THE docs SHALL state that an Amplify deployment is possible with the same build output, but only Vercel is configured here.
6. THE build SHALL NOT embed any secret, and the bundled fixtures SHALL contain only the Fake Values allowed by `safety.md`.

## Decisions taken

1. The engine gains `listEntryPoints`, `listCrownJewels` and `hopDistances` (Requirement 10); hop distance is defined in `graph-model.md`.
2. Colour tokens are defined in `.kiro/steering/game-design.md` (Requirement 9.1); dark mode only.
3. Normal Vercel build, no server routes, no `output: 'export'` (Requirement 12.1).
4. One upload limit, `MAX_FILE_BYTES` = 20 MB in `packages/engine/src/parsers/limits.ts`, exported and read by the UI (Requirement 3.4); the `iac-parsers` spec text is updated to match.
