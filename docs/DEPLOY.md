# Deploy the web app to Vercel

The web app (`apps/web`) is a Next.js 16 build with no server routes and no environment variables. The three haunted houses are bundled at build time, so the deployed site works offline from any cloud account. Nothing here is run by the repository's tests or by CI; you run the deploy.

## What was verified before this guide was written (2026-11-14)
- A clean checkout builds. The files git would track (230 files, including the new ones not yet committed) were copied to an empty temporary folder, then `npm ci` (73 s, exit 0) and `npm run build` (28 s, exit 0) ran at the repository root with Node 22.14 and npm 10. The build produced `/`, `/_not-found` and `/icon.svg`, all static.
- The engine is transpiled by the web build (`transpilePackages: ['@hauntedcloud/engine']` in `apps/web/next.config.ts`); `package-lock.json` is at the repository root and is what `npm ci` uses.
- All 431 relative imports in `apps/web`, `packages/engine/src`, `scripts` and the tests match the file name on disk exactly (Windows ignores case, Vercel's Linux builds do not).
- Engine tests (1147), web unit tests (146) and the Playwright suite (32) pass locally. Not verified: Vercel's own build image and region. That is what the first deploy shows.

## Settings that matter
| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `apps/web` | The Next.js app lives there. |
| Include source files outside of the Root Directory in the Build Step | **On** (the default) | The build imports `packages/engine` (the workspace package) and `fixtures/haunted-houses/*` (`plan.json` and `expected.json`) from outside `apps/web`. With this off, the build fails on the first import. |
| Framework Preset | Next.js | Also set by `apps/web/vercel.json`. |
| Install Command | `cd ../.. && npm ci` | From `apps/web/vercel.json`: installs the whole workspace from the root lock file. Do not override it in the dashboard. |
| Build Command | `npm run build` | From `apps/web/vercel.json`: runs `next build` in `apps/web`. |
| Output Directory | default (`.next`) | Leave empty. |
| Node.js Version | **22.x** (Project Settings, General) | The build was verified on Node 22. The repository only says `>=20`, which would let Vercel choose a newer major. |
| Environment Variables | **none** | See "What differs from local". |

## Steps
1. Commit and push everything (`git status` must be clean, including `docs/`, `scripts/` and the new files) to the branch Vercel will build, normally `main` on `github.com/muralidharand/HauntedCloud`.
2. In Vercel: **Add New → Project → Import Git Repository**, pick `HauntedCloud`.
3. On the configure screen: **Root Directory → Edit → `apps/web`**. Confirm **Include source files outside of the Root Directory in the Build Step** is on. Leave the Build and Output settings as detected (they show the `vercel.json` values). Add no environment variables.
4. **Deploy.** The first build takes about 1 to 2 minutes.
5. After the first deploy: **Settings → General → Node.js Version → 22.x**, then **Deployments → ⋯ → Redeploy**.
6. Run the checks below on the production URL.
7. Put the URL in `README.md` ("Live demo") and tell me; I will re-check it.

Command line alternative, from the repository root (needs `npm i -g vercel` and a login): `vercel link` (choose the project, root directory `apps/web`), then `vercel --prod`. The dashboard settings above still apply.

Later deploys: push to the connected branch, or **Redeploy** in the dashboard. A build fails if a sample `plan.json` is missing, so a deployed site cannot silently lose a house.

## Checks on the deployed URL
Numbers come from the engine run on the three houses (the same numbers the tests compare).

| House | Nodes | Edges | Entry points | Crown jewels | Attack paths | Choke point edges | Minimal fix set |
| --- | --- | --- | --- | --- | --- | --- | --- |
| manor | 7 | 4 | 1 | 1 | 1 | 3 | 1 step, cost 1 |
| asylum | 10 | 10 | 1 | 2 | 2 | 5 | 1 step, cost 1 |
| possessed-lab | 21 | 15 | 3 | 4 | 6 | 5 | 3 steps, cost 5 |

1. The page opens with the manor graph and no console errors. Pick **asylum** and **possessed-lab** in "Sample cloud": the node and edge counts above show in the summary strip.
2. Blast radius, Asylum: open the **Blast radius** tab, click `asylum-fn-role` (in the node list or on the graph). It must say "If this credential leaks": nodes reached 4, crown jewels reached 2, total sensitivity 1.8, reachable from internet "yes, 3 hops", on attack paths P1, P2. The reached nodes are highlighted in the graph.
3. Blast radius, Manor: click `manor-web` (a server, not a credential): title "Blast radius", nodes reached 2, crown jewels 1, total sensitivity 0.9.
4. Choke points: in the Asylum, the five edges between the function URL and the database password secret are thick and orange. Click one: the Details tab says "closes 2 of 2 paths", a fix cost and a rule id. The `pass-role` edge says "In the minimal fix set".
5. Possessed Lab: click each thick orange edge and look for "In the minimal fix set". Exactly three steps carry it (`internet → ci_deploy`, `agent_tools → customer_data`, `lb → ecs service`), and none of them is a read of the ECS task role (that access is declared as required, so the fix set never cuts it).
6. Upload `fixtures/haunted-houses/manor/plan.json` with **Upload plan.json**: it loads. Nothing is sent anywhere: open the browser network tab, there is no request after the page loads.

## What differs from local
- **Operating system.** Vercel builds on Linux, where file names are case-sensitive. Checked: no import differs in case from its file.
- **Node version.** Local development used Node 22.14. Set Node 22.x on the project (above).
- **Install.** Vercel runs `npm ci` from the root lock file (the `vercel.json` install command), the same as the clean-checkout build. A lock file out of sync with a `package.json` fails the install; run `npm install` locally and commit `package-lock.json` after any dependency change.
- **Files outside the app.** The build needs the repository above `apps/web`. Turning the "include files outside the Root Directory" setting off breaks the build.
- **Fixture bundling.** `plan.json` of each house and the `requiredAccess` of its `expected.json` are imported through the `@fixtures/*` path at build time and become part of the JavaScript bundle. Nothing is read from disk at runtime, and no file is copied into `apps/web`. The whole `expected.json` of each house is imported, so its notes and fix text ship in the bundle as well (a few kilobytes each).
- **File upload size.** The 20 MB limit (`MAX_FILE_BYTES` in `packages/engine/src/parsers/limits.ts`) is checked in the browser. An uploaded file is read with the browser File API and processed in memory; no request carries it to Vercel, so Vercel's request body limit for functions does not apply (there are no functions).
- **Environment variables.** None are needed, and two must stay unset: `NEXT_PUBLIC_E2E=1` would compile the Playwright test hook into the production bundle (a test checks that the normal build has none), and `NEXT_DIST_DIR` would move the build output away from `.next`, where Vercel looks.
- **Server code.** None. The three routes are prerendered static content, so no region, runtime or cold start matters. The AI narrator and any Bedrock call do not exist yet; when they do, the app must still work with AI off.
- **Tests.** The Playwright suite uses a separate build with a test hook and its own server (`apps/web/scripts/e2e-server.mjs`). It is not run on Vercel and cannot run against the production build, which has no hook; use the manual checks above.
