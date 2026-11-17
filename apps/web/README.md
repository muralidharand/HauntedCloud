# HauntedCloud web app

Next.js app: the maze game (first screen: pick a sample cloud, then play the attacker) and the plain analyst view ("Lights on", key `L`). Everything runs in the browser; uploads are never stored.

## Run

- `npm install`, then `npm run dev` (from the repository root) and open http://localhost:3000.
- Unit tests: `npm test --workspace apps/web`. Browser tests: `npm run test:e2e --workspace apps/web` (builds twice, the second build includes the test hook).
- Production build: `npm run build --workspace apps/web`.

## The maze

- `src/game/model/` is the pure game model (layout on a tile grid, corridor routing, run rules, fog, keys, score, fix overlay). It never computes a security result: it reads engine output.
- `src/game/render/` is Phaser 3 (tilemap, icons, input), loaded only in the browser. `src/game/ui/` holds the start screen with its idle preload, the HUD and the text panels.
- Halloween names live only in `src/game/theme.ts`. Credits for every asset are in `src/game/CREDITS.md`.
- Shared values: `.kiro/steering/game-design.md` ("Maze game values"), mirrored in `src/game/model/constants.ts`.

## Test hooks (E2E builds only)

Builds made with `NEXT_PUBLIC_E2E=1` expose `window.__hcTest` (analyst graph) and `window.__hcMaze` (read-only maze state, plus `chooseEntry`, `move`, `moveTo`). A normal build contains neither; a test checks the built files. With that variable, `?reveal=all` draws the whole maze and `?maze=fail` forces the start-up failure path.

## Deploy

See `vercel.json` and `docs/DEPLOY.md`.
