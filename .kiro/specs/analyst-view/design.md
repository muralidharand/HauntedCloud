# Design Document

## Overview

`analyst-view` is a client-side Next.js page that turns one `plan.json` into a Cytoscape graph plus inspection panels. Everything security-related comes from `@hauntedcloud/engine`; the web code only loads, maps engine output to display data, and renders it.

Three parts:

1. **Engine addition** (`packages/engine/src/analysis/basics.ts`): `listEntryPoints`, `listCrownJewels`, `hopDistances`. This is the only engine change besides exporting `MAX_FILE_BYTES` (already done, with the iac-parsers text updated).
2. **Load pipeline** (`apps/web/src/analyst/load.ts`): a pure function from `(label, plan text or object)` to either a `ScanSession` or a list of diagnostics. Never throws.
3. **UI** (`apps/web/src/analyst/*`): a single client component tree under `app/page.tsx`.

Steering already updated for this spec (steering first): colour tokens and node-type styles in `game-design.md`, the hop-distance definition in `graph-model.md`, `MAX_FILE_BYTES` in `limits.ts`. Tailwind tokens, the Cytoscape styles and the contrast test all read the one token module (below).

### Versions (checked against npm on 2026-11-13, pinned exactly in task 1)

`next` 16.4.6, `react` and `react-dom` 19.3.1, `tailwindcss` and `@tailwindcss/postcss` 4.3.5, `cytoscape` 3.35.0, `@playwright/test` 1.65.0, `eslint-config-next` 16.4.6. Cytoscape types: task 1 checks whether the package ships its own; `@types/cytoscape` is not added if it does.

## Architecture

```mermaid
flowchart LR
  subgraph build[Build time]
    F[fixtures/haunted-houses/*/plan.json] -->|JSON import via alias| H[houses.ts]
  end
  subgraph browser[Browser, no network]
    H --> L
    U[File input] -->|size check vs MAX_FILE_BYTES, file.text| L[load.ts]
    L -->|terraformPlanSource.load| P[resources, errors, skipped]
    P -->|scan| S[ScanResult]
    S --> B[basics: listEntryPoints, listCrownJewels, hopDistances]
    S --> Sess[ScanSession]
    B --> Sess
    P --> Sess
    Sess --> UI[AnalystApp state]
    UI --> G[GraphView: Cytoscape]
    UI --> D[Inspector: details and placeholders]
    UI --> N[NodeList]
    UI --> Sum[SummaryStrip]
    UI --> Dr[DiagnosticsDrawer]
  end
```

The engine package exports TypeScript source (`main`/`exports` point at `src/index.ts`), so Next must compile it: `transpilePackages: ['@hauntedcloud/engine']`.

### Selecting a house and uploading

```mermaid
sequenceDiagram
  participant User
  participant App as AnalystApp
  participant Load as load.ts
  participant Eng as engine
  User->>App: pick house / choose file
  alt upload
    App->>App: file.size > MAX_FILE_BYTES ? failure diagnostic, keep session
    App->>App: text = await file.text()
  end
  App->>Load: loadPlan(label, content)
  Load->>Eng: terraformPlanSource.load({files:[{name, content}]})
  Eng-->>Load: resources, errors, skipped
  alt errors with no resources
    Load-->>App: {ok:false, diagnostics}
  else
    Load->>Eng: scan({resources})  (try/catch GraphBuildError)
    Eng-->>Load: ScanResult
    Load->>Eng: listEntryPoints / listCrownJewels / hopDistances
    Load-->>App: {ok:true, session}
  end
  App->>App: ok: replace session, clear selection. fail: keep session, open drawer
```

## Engine addition: `analysis/basics.ts`

```ts
/** Node ids with an incoming edge from `internet` (any kind), sorted by code unit. */
export function listEntryPoints(graph: SecurityGraph): string[];

/** data/secret nodes with sensitivity >= CROWN_JEWEL_THRESHOLD, plus the pinned node ids that exist in the graph; sorted, no duplicates. */
export function listCrownJewels(graph: SecurityGraph, pins?: readonly string[]): string[];

/** Fewest-edge distance from `from` (default INTERNET_ID) following edge direction over all edges. Start = 0; unreachable nodes are absent. */
export function hopDistances(graph: SecurityGraph, from?: string): ReadonlyMap<string, number>;
```

- Definitions are exactly those in `graph-model.md`. The threshold is imported from `graph/sensitivity.ts`; no literal `0.7`.
- `listEntryPoints` returns nodes, not edges, and excludes `internet` itself. A node reached by several internet edges is listed once.
- `pins` are node ids (the resolved `ScanResult.crownJewelPins`); an id not in the graph is ignored. Resolving addresses to ids stays in the builder.
- `hopDistances` is a plain BFS over an adjacency index built once; ties and order do not matter because the result is a map. If `from` is not a node, the map is empty.
- No Node-only API. Exported from `index.ts`. Added to the public API list in the `structure.md` comment only if that file lists analyses (it already names `analysis/`).

Property tests (fast-check, over random graphs built with `buildGraph` from generated resources, as the existing graph tests do):

1. Every entry point has an incoming edge from `internet`, and every node with such an edge is listed.
2. `hopDistances(g).get('internet') === 0`.
3. Every other reported distance d >= 1 has an in-edge from a node at distance d - 1, and no edge goes from a node at distance a to a node with distance greater than a + 1 (so no shortcut exists).
4. A node is reachable over edges from `internet` if and only if it has a distance.
5. Every crown jewel is a `data`/`secret` node at or above the threshold, or a pinned existing node, and every such node is listed.
6. Determinism: shuffling the order of nodes and edges in the input graph gives identical results (lists sorted).

Unit tests: the three haunted houses (parse with the public parser): entry points and crown jewels equal `expected.json` (`entryPoints[].node`, `crownJewels`), and the hop distance of every entry point is 1. These tests are a consequence check of the answer keys; they are the first test that the engine side of this view is right.

## Load pipeline: `apps/web/src/analyst/load.ts`

```ts
export type UiDiagnostic = {
  severity: 'error' | 'warning' | 'info';
  origin: 'upload' | 'parser' | 'build';
  message: string;
  file?: string;
  line?: number;       // omitted when 0 (unknown)
  code?: string;       // GraphBuildError code, MISSING_TARGET
};

export type ScanSession = {
  label: string;                       // house name or uploaded file name
  result: ScanResult;                  // engine output, untouched
  diagnostics: UiDiagnostic[];         // parser errors/warnings + meta.warnings, engine order
  skipped: SkippedSummary;             // engine output, untouched
  entryPoints: ReadonlySet<string>;    // from listEntryPoints
  crownJewels: ReadonlySet<string>;    // from listCrownJewels(graph, result.crownJewelPins)
  hops: ReadonlyMap<string, number>;   // from hopDistances
};

export type LoadOutcome =
  | { ok: true; session: ScanSession }
  | { ok: false; diagnostics: UiDiagnostic[] };

export function loadPlan(label: string, content: string | object): LoadOutcome;
```

Rules:
- Calls `terraformPlanSource.load({ files: [{ name: label, content }] })` then `scan({ resources })`. The `label` is the source file name passed to the parser, so Diagnostics and evidence show it.
- `ok: false` when the parser reports at least one `error` and returned no resources, or when `scan` throws. A thrown `GraphBuildError` becomes one diagnostic with `code` and `message`; any other exception becomes "internal error (<name>)" with no message text.
- A plan that parses to zero resources with only warnings is `ok: true` with a one-node graph (just `internet`); the graph view shows the "no resources found" message (Req 4.12).
- A parser `warning` or `error` alongside resources is `ok: true`; the drawer shows them. The summary strip counts them by severity.
- `SourceError.severity` defaults to `error` when absent (as in `iac-parsing.md`). `line` of 0 or absent is dropped.
- Houses go through the same function with the bundled JSON object as `content` (the loader accepts objects), so house and upload paths cannot diverge.
- No security logic: the file only calls engine functions and copies fields.

`apps/web/src/analyst/houses.ts` holds the three imports and their display metadata:

```ts
import manor from '@fixtures/haunted-houses/manor/plan.json';
// ... asylum, possessed-lab
export const HOUSES = [
  { id: 'manor', difficulty: 'easy', plan: manor },
  ...
] as const;
```

`@fixtures/*` is a `tsconfig` path to `../../fixtures/*`. Files outside the app directory need explicit Next configuration: `turbopack.root` (and `outputFileTracingRoot`) set to the repository root, and `experimental.externalDir` if the bundler needs it. Task 1 is a spike that proves a production build bundles the JSON; the fallback, if it cannot be made to work, is a build-time script that writes a gitignored `src/analyst/generated/houses.json` (Requirement 2.5 allows a generated, ignored artefact but not a committed copy; this will be confirmed with the user before doing it). The build fails if a plan file is missing, because a missing static import is a compile error (Req 12.4).

## UI structure

```
app/layout.tsx            html lang, dark body, metadata, no analytics
app/page.tsx              <AnalystApp/> (client)
app/globals.css           @import "tailwindcss"; @config "../../tailwind.config.ts"; focus ring, reduced-motion
analyst/
  AnalystApp.tsx          state (reducer), top-level layout
  TopBar.tsx              HousePicker + UploadButton + source label
  SummaryStrip.tsx        counts + diagnostics button
  GraphView.tsx           Cytoscape lifecycle, legend, zoom/fit buttons, a11y summary
  graph-elements.ts       ScanSession -> Cytoscape elements (data only)
  graph-style.ts          tokens -> Cytoscape stylesheet
  NodeList.tsx            searchable, type-filtered list (keyboard path to every node)
  Inspector.tsx           tabs: Details | Attack paths | Blast radius
  NodeDetails.tsx / EdgeDetails.tsx
  AttackPathsPanel.tsx / BlastRadiusPanel.tsx   placeholders with typed props
  DiagnosticsDrawer.tsx   native <dialog>
  load.ts, houses.ts, text.ts, tokens.ts
tailwind.config.ts        imports tokens.ts
```

### Tokens (single definition in code)

`apps/web/src/analyst/tokens.ts` exports the table from `game-design.md` as a typed object (`colors`, `nodeTypeStyles`). `tailwind.config.ts` maps `colors` into `theme.extend.colors` (so `bg-surface`, `text-text-muted`, `border-border`, `ring-accent` work), and Tailwind 4 loads it through the `@config` directive. `graph-style.ts` imports the same object. A unit test (Vitest in `apps/web`) parses the markdown table in `game-design.md` and asserts that `tokens.ts` equals it, and computes WCAG contrast for each text and control colour on its background (text on background and surface, text-muted on surface, accent and critical and crown-jewel as non-text on background at 3:1).

### State

```ts
type State = {
  session: ScanSession;
  selection: { kind: 'node' | 'edge'; id: string } | null;   // edge id = engine edgeKey(edge)
  tab: 'details' | 'paths' | 'blast';
  drawerOpen: boolean;
  failure: UiDiagnostic[] | null;       // last failed load, shown in the drawer; session unchanged
  busy: boolean;
};
```

Actions: `load-ok`, `load-failed`, `select`, `clear-selection`, `set-tab`, `set-drawer`. A reducer keeps the transitions testable. On `load-ok` the selection clears and `failure` clears. On `load-failed` the previous session stays and the drawer opens.

Loading runs after a paint (`setTimeout(0)` inside a transition) so the "Scanning..." status appears for large files. Moving the scan to a Web Worker is not in scope; a 500-resource plan must finish under 3 s (tech.md) and a test measures it.

### Graph view

Elements (`graph-elements.ts`): one Cytoscape node per `graph.nodes` entry, one edge per `graph.edges` entry; nothing added, hidden or merged (Req 4.1).

```ts
node.data = { id, label: node.name, type, ring, isEntry, isJewel }
edge.data = { id: edgeKey(e), source: from, target: to, kind, conditional: confidence === 'conditional' }
```

- `ring`: `hops.get(id)` when present; otherwise `maxRing + 1` where `maxRing` is the largest distance (so unreachable nodes form the outermost ring). The UI only takes the map from the engine and chooses a ring for absent nodes.
- `isEntry`, `isJewel`: set membership in the engine-provided sets.
- Layout `concentric`: `concentric: n => maxRing + 1 - n.data('ring')` (higher value = closer to centre, so `internet` is at the centre), `levelWidth: () => 1`, `minNodeSpacing: 40`, `avoidOverlap: true`, `animate: !prefersReducedMotion`. With `animate: false` the layout is applied synchronously.
- Style (`graph-style.ts`), all values from `tokens.ts`:
  - node: `background-color` by type, `shape` by type, `label: data(label)`, `color: text`, `text-valign: bottom`, `text-wrap: ellipsis`, `text-max-width: 120px`, `font-size` 11.
  - `node[?isJewel]`: `background-color: crown-jewel`.
  - `node[?isEntry]`: `border-width: 3`, `border-color: critical`.
  - `node:selected`: `underlay-color: accent`, `underlay-opacity: 0.45`, `underlay-padding: 6`.
  - edge: `curve-style: bezier`, `target-arrow-shape: triangle`, `line-color` and arrow `text-muted` at 0.7 opacity, `width: 1.5`, no label.
  - `edge[?conditional]`: `line-style: dashed`.
  - `edge:selected`, `edge.hover`: `line-color: accent`, `label: data(kind)`, `color: text`, `text-background-color: surface-raised`, `text-background-opacity: 1`.
  - `node.hover` shows nothing extra (node labels are always on).
- Interaction: `tap` on a node or edge dispatches `select`; tap on the background clears; mouseover and mouseout toggle the `hover` class on edges. Zoom, pan and fit-to-screen buttons call `cy.zoom`, `cy.fit` (44 px targets). `userZoomingEnabled` and `userPanningEnabled` stay on. `wheelSensitivity` lowered to avoid jumpy zoom.
- Selection sync: selecting from the node list, from a connected-edge link in the details, or by tap all go through `state.selection`; a `useEffect` calls `cy.elements().unselect()`, selects the matching element and `cy.animate({ center })` (no animation when reduced motion). Cytoscape's own selection events dispatch the same action, guarded against feedback loops by comparing ids.
- Lifecycle: Cytoscape is imported dynamically in the client component (it needs the DOM), created once per mount, and given new `elements` through `cy.batch(() => { cy.elements().remove(); cy.add(...); })` followed by `layout.run()` and `fit`. It is destroyed on unmount.
- Accessibility: the container has `role="img"`, an `aria-label` ("Security graph of <label>"), and `aria-describedby` pointing to a visually hidden text summary (counts, selected element). `data-node-count` and `data-edge-count` attributes on the container are set from `cy.nodes().length` and `cy.edges().length` after the layout (the Playwright tests read the real rendered counts, not state).
- Legend: a static component listing each node type (swatch plus shape name), crown jewel, entry point outline, dashed conditional edge. Its swatches come from `tokens.ts`.
- Empty state: when the graph has only the `internet` node, an overlay says no resources were found and points to the drawer.

### Node list

`NodeList` shows all nodes sorted by ring then name (display sort of engine data), with a search box (substring on name and id) and a type filter (`select`). Each row is a button: name, type text, an "entry point" and a "crown jewel" text badge, ring number. Enter or Space selects. It is the keyboard and screen-reader path to every node; edges are reached from a node's details (incoming and outgoing lists, each a button).

### Inspector

Tabs (`role="tablist"`, arrow-key navigation): Details, Attack paths, Blast radius.

- `NodeDetails`: id, name, type, subtype, tags as a sorted `<dl>`, sensitivity and exposure (formatted to two decimals), findings list, source (`file` and `line`, with "line unknown" for 0), badges, and incoming and outgoing edge buttons.
- `EdgeDetails`: from and to (name plus id, each a button that selects the node), kind, weight, confidence, technique, logged (yes, no, unknown), evidence (file, line, statement in a `<pre class="whitespace-pre-wrap">`).
- All strings go through `text.ts`:

```ts
/** Plain string for display. Never returns markup; objects are never rendered. */
export function displayText(value: unknown): string;
```

  React escapes text, and `dangerouslySetInnerHTML` is banned by an ESLint rule (`react/no-danger`) for `apps/web`. The UI reads only `ScanSession` (engine output). It never receives the raw plan after loading (`load.ts` does not retain it), which is how a Redacted Value cannot reach the DOM.
- Placeholders: `AttackPathsPanel` and `BlastRadiusPanel` take `{ session: ScanSession; selection: Selection | null }` and render a short description and the owning spec name ("provided by the attack-paths spec"). No sample data.

### Diagnostics drawer

A native `<dialog>` opened with `showModal()`: the browser gives focus trapping, `Escape` to close and focus return to the opener. On `xl` and wider it is styled as a right-hand panel; below that as a bottom sheet (`inset-x-0 bottom-0 max-h-[85dvh]`). Sections: Errors and warnings (parser and build diagnostics plus a failed-upload `failure` list when present), Skipped types (unsupported, with counts, and context-only, with counts), Build warnings (`MISSING_TARGET` with address). Empty state text when all are empty. The `failure` list shows above the session diagnostics and is labelled with the rejected file name.

### Summary strip and top bar

Summary strip: source label, nodes (`meta.nodeCount`), edges (`meta.edgeCount`), entry points (`entryPoints.size`), crown jewels (`crownJewels.size`), and a button "N errors, M warnings" that opens the drawer. Each count has a visible label and a `data-testid`.

Top bar: house `<select>` (labelled "Sample cloud", options "manor (easy)", ...), an upload button implemented as a visible `<label>` with a visually hidden `<input type="file" accept=".json,application/json">` so it works with keyboard and with Playwright's `setInputFiles`, and the source label text. The top bar wraps on narrow screens.

### Responsive layout

| Width | Layout |
| --- | --- |
| >= 1280 px (`xl`) | Grid: node list (16 rem, collapsible), graph (flex), inspector (24 rem). Summary strip above. Drawer on the right. |
| < 1280 px | Graph fills the width under the strip. "Nodes" and "Inspector" buttons (44 px) open sheets (`<dialog>`, bottom sheet). Selecting a node on the graph opens the Inspector sheet. Closing it clears the selection. |

A `useMediaQuery('(min-width: 1280px)')` hook (client only, after mount) chooses between inline panels and sheets; the first render before mount uses the narrow layout to avoid layout shift on phones. No horizontal page scroll: containers use `min-w-0` and the graph container uses `overflow-hidden`.

### Accessibility checklist

Landmarks: `header` (top bar), `main`, `aside` (inspector), `region` named "Summary". Focus ring: `outline-2 outline-accent outline-offset-2` globally. Buttons and inputs have visible text or `aria-label`. `prefers-reduced-motion` disables Cytoscape animation and CSS transitions. The page makes no claim of full WCAG conformance (needs manual assistive technology testing).

## Error handling

| Case | Behaviour |
| --- | --- |
| Not JSON, not a plan, depth or size over limit | Parser returns `error` Diagnostic and no resources: `ok:false`, drawer opens, session kept |
| File over `MAX_FILE_BYTES` | Rejected before `file.text()`, diagnostic names the limit in MB, session kept |
| `GraphBuildError` from `scan` | `ok:false` with `code` and `message`, session kept |
| Unknown exception | One "internal error (<name>)" diagnostic, no message text, session kept |
| Plan with unsupported types | `ok:true`, warnings and skipped summary in the drawer |
| File read failure (`file.text()` rejects) | `ok:false` diagnostic "could not read the file" |
| Cytoscape throws while building | React error boundary around `GraphView` shows "graph could not be drawn" with the node list still usable |

## Testing

Unit (Vitest, in `apps/web` and `packages/engine`):
- Engine `basics` unit and property tests (see above).
- `load.ts`: each house gives a session whose counts equal `scan` on the same resources; malformed inputs give `ok:false` and never throw (a fast-check property over arbitrary JSON values and strings: `loadPlan` never throws).
- `graph-elements.ts`: element counts equal graph counts; every `ring` equals `hops` or `maxRing + 1`; conditional edges flagged.
- `tokens.ts` equals the `game-design.md` table; contrast checks.
- Reducer transitions.

Playwright (`apps/web/e2e/`, against `next build` + `next start` on a fixed local port, `playwright.config.ts` with `webServer`):
1. For each house: pick it; the graph container's `data-node-count` equals the oracle node count; the summary strip nodes count equals it too. The oracle runs in the test process: `terraformPlanSource.load` then `buildGraph` (strict) on the same `plan.json`, independent of the UI's `scan` path. (Risk: Playwright must transpile the engine's TypeScript source; task 1 proves it, with a fallback of precomputed counts written by a script that is itself tested against the engine.)
2. Click a node: the graph is a canvas, so the test (a) selects a node through the node list, and (b) taps a node on the canvas by asking the test hook `window.__hcTest.renderedPosition(nodeId)` for its screen position and clicking there. The Inspector opens with the node's name and type.
3. Upload invalid JSON, then a JSON object that is not a plan: the drawer opens with an error, the page still has the graph of the previous house, and loading another house afterwards works.
4. Upload a valid plan (a copy of the asylum plan written by the test) and assert the sensitive value flagged in `sensitive_values` (the `EXAMPLE-` password) appears nowhere in `document.body.innerText`, in any attribute, or in the page HTML.
5. Console has no errors and no request leaves `localhost` during a house load (`page.on('request')`).
6. Phone viewport 390 x 844: `document.documentElement.scrollWidth <= innerWidth`; selecting from the node list opens the Inspector sheet, which has a close button; Escape closes it.
7. Keyboard: Tab reaches picker, upload, summary drawer button, node list; Enter on a node row opens its details.
8. A 500-resource generated plan (written by a test helper into a temp file; not committed) loads in under 3 s (measured from `setInputFiles` to `data-node-count` set).

`window.__hcTest` is created only when `NEXT_PUBLIC_E2E === '1'`, which the Playwright `webServer` sets at build time; the production deploy does not set it, so the deployed bundle has no hook. A test asserts the hook is absent in a build without the variable.

## Deployment

- `apps/web/vercel.json` (checked against the Vercel docs in task 1.4): `{ "$schema": "https://openapi.vercel.sh/vercel.json", "framework": "nextjs", "installCommand": "cd ../.. && npm install", "buildCommand": "npm run build" }`. The Vercel project setting "Root Directory" is `apps/web`, and "Include files outside the root directory in the Build Step" stays on (the default), so `packages/engine` and `fixtures/` are available to the build. The README documents these dashboard settings.
- No environment variables, no API routes, no `output: 'export'`.
- `README.md` sections: what it is, run locally (`npm install`, `npm run dev`), tests (`npm test`, `npm run test:e2e --workspace apps/web`), production build, deploying to Vercel (import repo, settings, redeploy), Amplify note (same build output; not configured).
- Root scripts: `dev` already forwards to `apps/web`; add `build` (web build) and `test:e2e`. `lint` already forwards to workspaces.

## Requirement coverage

| Requirement | Design section |
| --- | --- |
| 1 Project and engine integration | Overview, Architecture (`transpilePackages`), UI structure |
| 2 Built-in houses | `houses.ts`, selecting a house |
| 3 Upload | Load pipeline, Error handling, Top bar |
| 4 Graph view | Graph view |
| 5 Detail panel | Inspector, `text.ts` |
| 6 Summary strip | Summary strip and top bar |
| 7 Diagnostics drawer | Diagnostics drawer |
| 8 Placeholder panels | Inspector |
| 9 Appearance and accessibility | Tokens, Responsive layout, Accessibility checklist |
| 10 UI shows engine output only | Engine addition, Load pipeline |
| 11 Playwright tests | Testing |
| 12 Deployment | Deployment |

## Decisions and risks

- Tailwind 4 normally uses CSS `@theme`; the `@config` directive keeps tokens in one TypeScript module that Cytoscape can import. If `@config` is dropped in a later Tailwind version, a small script can generate the `@theme` block from `tokens.ts`.
- Importing JSON from `fixtures/` outside `apps/web` depends on bundler root settings; task 1 is a spike for this and for the Playwright-imports-engine question, before any UI work.
- The test hook `window.__hcTest` is the only way to click a canvas node reliably; it is compiled out of the deployed build.
- Scanning runs on the main thread. A worker is a later optimisation if the 3 s budget is missed.

## Revisions after implementation

- **Engine functions instead of UI logic.** The requirements said the UI never computes security results, but the engine had no entry-point, crown-jewel or hop-distance function. Task 1 added `listEntryPoints`, `listCrownJewels` and `hopDistances` to the engine (`analysis/basics.ts`); the later specs reuse them.
- **Spike first.** A spike task settled three risks before any UI work: fixtures outside the app, Playwright importing engine source, and the Vercel monorepo settings. The result is recorded at the top of `apps/web/next.config.ts`.
- **jsdom is pinned to 26.1.0** (root `package.json` override). jsdom 31 needs a newer Node than 22.14.
- **Playwright MCP found two bugs unit tests could not see:** an empty graph (Cytoscape sets its container to `position: relative`, which collapsed an `absolute inset-0` box to height 0) and a missing favicon that would fail a "no console errors" test.
- **The view grew.** The view in this spec is the plain "lights on" graph. Later specs added panels to it: attack paths, blast radius, the Fix tab, detection coverage and decoy suggestions. Each reads engine results only; `wording.test.ts` and the traversal guard fail if the UI computes a path, a score or a reachability.
- **Test hook.** `window.__hcTest` (graph view) stays; the maze has its own `window.__hcMaze`. Both exist only in builds made with `NEXT_PUBLIC_E2E=1`.
