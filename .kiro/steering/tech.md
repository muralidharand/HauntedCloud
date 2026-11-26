---
inclusion: always
---

# Tech stack and constraints

Facts below were checked against `package.json` files and the code on 2026-11-26. Where the build differs from the plan in the first version of this file, the text says "not built".

## Language and runtime
- TypeScript everywhere, `strict: true` (TypeScript 5.9). npm workspaces monorepo.
- Node.js 20 or newer (`engines` in the root `package.json`; CI runs Node 20). The development machine runs Node 22.14, and `readme.md` and `docs/DEPLOY.md` tell the Vercel project to use Node 22.x. jsdom is pinned to 26.1.0 because jsdom 31 needs a newer Node than 22.14.

## Packages
| Package | Purpose | Key libraries (pinned versions) |
| --- | --- | --- |
| `packages/engine` | Pure security engine: parsers, graph, analyses, scoring, remediation, detection coverage, decoys, report and diff. No UI, no network, no Node-only APIs in `src`. | graphology 0.26 (`MultiDirectedGraph`), zod 4. Dijkstra, Yen's k-shortest paths and Dinic min-cut are written in the engine; `graphology-shortest-path`, `graphology-traversal`, an HCL parser and `js-yaml` are not used (`js-yaml` is a test dependency only) |
| `packages/theme` | The only place with Halloween words (`theme.ts`, `vocabulary.ts`), shared by the web app and the action | imports engine types only |
| `apps/web` | Next.js app: maze game, analyst view, defend loop | Next.js 16.4 (App Router), React 19, Phaser 3.90, Cytoscape.js 3.35, Tailwind CSS 4.3 |
| `apps/cli` | `haunted scan` and `haunted diff` for local and CI use (`node apps/cli/dist/haunted.js`) | commander 15, chalk 6 |
| `apps/action` | GitHub Action / PR bot: one sticky comment, optional SARIF. `dist/` is committed | @actions/core 3, @actions/github 9 |

Not built: a CloudFormation parser, an HCL parser, an IAM JSON loader, a `rules/` layer with `HC-*` rule files, the Bedrock narrator, live AWS mode, and the optional Checkov/Trivy backend. The engine reads Terraform plan JSON (`terraform show -json`) only.

## Testing
- Unit tests: Vitest 3.2 (engine, web, theme, cli, action).
- Property-based tests: fast-check 4 with Vitest, in `packages/engine/test/properties/`. Every analysis has properties; numbers 1 to 29 are listed in `graph-model.md`, `remediation.md`, `detection-coverage.md` and `decoys.md`.
- Snapshot tests: expected paths for every haunted house in `fixtures/haunted-houses/*/expected.json`; CLI golden files in `apps/cli` (`npm run goldens`); the action `dist` is rebuilt in a test and must match.
- UI tests: Playwright 1.65 (`apps/web/e2e`, 17 spec files, `chromium` project plus a `motion` project for the animation and perf specs). The Playwright MCP server was also used by hand to look at the real UI.
- Counts on 2026-11-26: engine 104 files / 1719 tests; web unit 43 files / 425 tests.
- **The slow suite:** `packages/engine/test/properties/graph.properties.test.ts` takes about 45 s alone. The next slowest files are `decoys.properties` (14 s), `attack-paths.properties` (12 s), `visibility.properties`, `plan.properties` and `fix-performance` (8 s each). The engine vitest `testTimeout` is 30 s for that reason, and a full engine run takes about 40 to 60 s.
- Performance checks: engine tests time a 500-resource plan against the 3 s budget (`fix-performance.test.ts`, `decoys/performance.test.ts`, `detection/performance.test.ts`, best of three). `npm run perf` (in `apps/web`, runs `scripts/perf.mjs`) is the maze frame-time check with motion on: median 20 ms, p95 33 ms, local use only. CI runs the same spec without `HC_PERF_STRICT` and only reports the numbers.
- Mutation checks of the maze tests: `apps/web/scripts/mutate.ps1` and `mutate-e2e.ps1`.

## AI
- Amazon Bedrock is meant ONLY for explaining findings and fixes in plain language (the "Crypt Keeper" narrator). **Not built.** The app has no AI call anywhere; every explanation is templated text, so "works with AI turned off" is true by construction.
- Detection, paths, scores and fixes are deterministic code. Never let an LLM decide whether a path exists.

## Hosting
- Web app: static/edge-friendly Next.js build with no server routes. `apps/web/vercel.json` is configured for Vercel (Root Directory `apps/web`). `docs/DEPLOY.md` has the steps. Whether the live URL is published is tracked in `readme.md`, not here. AWS Amplify can build the same app but is not configured.
- No backend. The optional Checkov/Trivy container was not built, and nothing depends on it.

## Constraints
- The engine runs in the browser and in Node with the same code. No Node-only APIs inside `packages/engine/src` (no `fs`, no `child_process`); a boundaries test checks the remediation code. File reading happens in the CLI, the action or the web layer.
- Offline-first: the three built-in haunted houses are bundled at build time and work with no network.
- Performance: a 500-resource Terraform plan must scan in under 3 seconds (tested in Node; the browser run is covered by a Playwright test that loads a 500-resource plan).
- Dependencies are pinned to exact versions.

## Commands
- `npm test`: all workspace unit tests (not Playwright).
- `npm run test:engine`: engine unit and property tests (includes the slow suite).
- `npm run test:rules`: prints "NO RULE TESTS FOUND ... Nothing was run" because no rule files exist.
- `npm run snapshots`: rewrites `entryPoints`, `crownJewels` and `attackPaths` of each `expected.json` (`--check` proves a second run changes nothing).
- `npm run dev`: the web app. `npm run build`: production build of the web app.
- `npm run lint`: ESLint and `tsc --noEmit` in every workspace.
- `npm run test:e2e`: Playwright (first run: `npx playwright install chromium`).
- `npm run perf --workspace apps/web`: frame-time check.
- `npm run secret-scan`: the repository secret scan (fixture fake keys are allowlisted; covers `apps/action/dist`).
- `npm run build:cli`, `npm run build:action`, `npm run goldens`: CLI and action bundles and golden files.
- `npm run fixtures:plan`, `npm run fixtures:validate`: regenerate and check the house plans (need Terraform; never `apply`).
