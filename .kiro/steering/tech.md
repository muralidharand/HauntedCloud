---
inclusion: always
---

# Tech stack and constraints

## Language and runtime
- TypeScript everywhere, `strict: true`. Node.js 20+.
- npm workspaces monorepo.

## Packages
| Package | Purpose | Key libraries |
| --- | --- | --- |
| `packages/engine` | Pure security engine: parsers, graph, analyses, rules, remediation. No UI, no network. | graphology, graphology-shortest-path, graphology-traversal, hcl2-parser (or equivalent HCL-to-JSON), js-yaml, zod |
| `apps/web` | Next.js app: maze game + analyst view + defend loop | Next.js (App Router), Phaser 3, Cytoscape.js, Tailwind CSS |
| `apps/cli` | `haunted scan ./infra` for local and CI use | commander, chalk |
| `apps/action` | GitHub Action / PR bot that comments new paths | @actions/core, @actions/github |

## Testing
- Unit tests: Vitest.
- Property-based tests: fast-check, run with Vitest. Every analysis in the engine must have at least one property test (see graph-model.md for the required properties).
- Snapshot tests: expected attack paths for every haunted house in `fixtures/haunted-houses/*/expected.json`.
- UI smoke tests: Playwright.

## AI
- Amazon Bedrock is used ONLY to explain findings and fixes in plain language (the "Crypt Keeper" narrator).
- Detection, paths, scores and fixes are deterministic code. Never let an LLM decide whether a path exists.
- The app must work fully with AI turned off (narration falls back to templated text).

## Hosting
- Web app: static/edge-friendly; deployable to Vercel or AWS Amplify.
- Optional backend for Checkov/Trivy scans: container on AWS Lambda or Fargate. The demo must not depend on it.

## Constraints
- The engine runs in the browser and in Node with the same code. No Node-only APIs inside `packages/engine/src` (no `fs`, no `child_process`). File reading happens in the CLI or web layer.
- Offline-first: the three built-in haunted houses work with no network.
- Performance: a 500-resource Terraform plan must scan in under 3 seconds in the browser.

## Commands
- `npm test` — all tests
- `npm run test:engine` — engine unit + property tests
- `npm run test:rules` — rule tests against all haunted houses
- `npm run snapshots` — regenerate expected paths for fixtures
- `npm run dev` — run the web app
- `npm run lint` — ESLint + type check
