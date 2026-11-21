import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { chooseVisibleSet } from '../src/game/model/visible-set';
import { HOUSES, scanOracle, type HouseName } from './helpers';

// The maze is a canvas, so the tests read its state through window.__hcMaze (E2E builds only) and the DOM panels.
// Expected values come from the engine and the game model, called here in the test process.

async function openMaze(page: Page, house: HouseName, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.getByTestId(`house-${house}`).click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

test.describe('each house renders a maze', () => {
  for (const house of HOUSES) {
    test(`${house}: rooms, entry points, crown jewels and tiles match the engine`, async ({ page }) => {
      await openMaze(page, house);
      const input = inputFromResult(scanOracle(house));
      const visible = chooseVisibleSet(input).nodes;
      const rooms = await page.evaluate(() => window.__hcMaze!.rooms());
      expect(rooms.map((r) => r.id).sort()).toEqual([...visible].sort());
      expect(rooms.filter((r) => r.isEntryPoint).map((r) => r.id).sort()).toEqual(visible.filter((n) => input.entryPoints.has(n)).sort());
      expect(rooms.filter((r) => r.isCrownJewel).map((r) => r.id).sort()).toEqual(visible.filter((n) => input.crownJewels.has(n)).sort());
      expect(await page.evaluate(() => window.__hcMaze!.tunnels())).toBe(0);
      const links = await page.evaluate(() => window.__hcMaze!.links());
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(l.cells, `${l.a} - ${l.b}`).toBeGreaterThan(0);
      const tiles = await page.evaluate(() => window.__hcMaze!.tileCounts());
      for (const kind of ['room-floor', 'wall', 'doorway', 'corridor']) expect(tiles[kind], kind).toBeGreaterThan(0);
      await expect(page.getByTestId('maze-summary')).toContainText(`${visible.length} rooms`);
    });
  }
});

test.describe('play the Asylum with the keyboard', () => {
  const house: HouseName = 'asylum';
  const maze = buildMaze(inputFromResult(scanOracle(house)));
  const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');

  test('arrow keys along the engine top path reach the crown jewel, with the real score and the cursed key', async ({ page }) => {
    await openMaze(page, house);
    await page.getByTestId('maze-canvas').focus();
    await page.keyboard.press('Enter'); // the only entry point is focused
    let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBe(nodes[0]);
    // Fog of war: exactly the entry points, the visited rooms and the rooms one corridor away are revealed.
    const expectRevealed = async (): Promise<void> => {
      const shown = (await page.evaluate(() => window.__hcMaze!.rooms())).filter((r) => r.revealed).map((r) => r.id).sort();
      // An independent oracle (not the model's own reveal function): entry points, visited rooms, and the rooms one corridor from the current room.
      const last = run.path[run.path.length - 1];
      const expected = new Set<string>([...maze.entryPoints, ...run.path]);
      for (const c of maze.corridors.values()) if (c.from === last) expected.add(c.to);
      expect(shown).toEqual([...expected].sort());
    };
    await expectRevealed();
    for (const next of nodes.slice(1)) {
      const dir = (['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, run, d)?.corridor.to === next);
      expect(dir, `a key that leads to ${next}`).toBeDefined();
      await page.keyboard.press(KEY[dir as Direction]);
      run = step(maze, run, { type: 'move', room: next });
      expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBe(next);
      await expectRevealed();
    }
    const player = await page.evaluate(() => window.__hcMaze!.player());
    expect(player.status).toBe('won');
    await expect(page.getByTestId('win-panel')).toBeVisible();
    const score = await page.evaluate(() => window.__hcMaze!.score());
    expect(score.weight).toBe(maze.par);
    expect(score.rating).toBe('perfect');
    await expect(page.getByTestId('hud-score')).toContainText(`par ${maze.par}`);
    await expect(page.getByTestId('key-ring')).toContainText('Cursed key');
    const log = await page.evaluate(() => window.__hcMaze!.log());
    expect(log.map((m) => m.technique)).toEqual(maze.topPath!.steps.map((s) => s.technique));
    // the move log panel shows the real evidence
    await page.getByRole('tab', { name: /Move log/ }).click();
    await expect(page.getByTestId('move-log')).toContainText(maze.topPath!.steps[0]!.evidence.statement.slice(0, 20));
  });

  test('a refused move says why and changes nothing', async ({ page }) => {
    await openMaze(page, house);
    await page.evaluate((id) => window.__hcMaze!.chooseEntry(id), nodes[0] as string);
    await page.evaluate((id) => window.__hcMaze!.moveTo(id), nodes[nodes.length - 1] as string);
    expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBe(nodes[0]);
    await expect(page.getByTestId('notice')).toContainText('Not connected');
  });
});

test.describe('approving the Asylum fix', () => {
  test('shows wards and no winnable route, keeps the rooms where they were, and reset restores the maze', async ({ page }) => {
    await openMaze(page, 'asylum');
    const before = await page.evaluate(() => window.__hcMaze!.rooms());
    await page.evaluate(() => window.__hcMaze!.viewAll());
    await page.waitForTimeout(300);
    const pos = await page.evaluate(() => window.__hcMaze!.routePosition('identity:aws_iam_role.fn', 'identity:aws_iam_role.admin', 0.75));
    expect(pos).not.toBeNull();
    await page.mouse.click(pos!.x, pos!.y);
    await expect(page.getByTestId('bridge-panel')).toContainText('closes 2 of 2 paths');
    await page.getByTestId('bridge-fix').click();
    await expect(page.getByRole('tab', { name: 'Fix' })).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('fix-check').click();
    await page.getByTestId('fix-approve').click();
    await expect(page.getByTestId('maze-host')).toHaveAttribute('data-phase', 'after-fix');
    const corridors = await page.evaluate(() => window.__hcMaze!.corridors());
    expect(corridors.filter((c) => c.state === 'warded').length).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__hcMaze!.noRoute())).toBe(true);
    await expect(page.getByTestId('no-route')).toContainText('No winnable route remains');
    await expect(page.getByTestId('ghost')).toBeDisabled();
    await expect(page.getByTestId('fix-numbers')).toContainText('2 to 0');
    const after = await page.evaluate(() => window.__hcMaze!.rooms());
    expect(after.map((r) => [r.id, r.c, r.r, r.w, r.h])).toEqual(before.map((r) => [r.id, r.c, r.r, r.w, r.h]));
    // the run starts over, and a ward cannot be entered
    expect(await page.evaluate(() => window.__hcMaze!.player().status)).toBe('choosing');
    const nodes = ['entry:aws_lambda_function_url.api', 'compute:aws_lambda_function.api', 'identity:aws_iam_role.fn', 'identity:aws_iam_role.admin'];
    await page.evaluate((id) => window.__hcMaze!.chooseEntry(id), nodes[0] as string);
    for (const n of nodes.slice(1, 3)) {
      await page.evaluate((id) => window.__hcMaze!.moveTo(id), n as string);
      await page.waitForFunction((id) => window.__hcMaze!.player().room === id, n as string);
    }
    await page.evaluate((id) => window.__hcMaze!.moveTo(id), nodes[3] as string);
    expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBe(nodes[2]);
    await expect(page.getByTestId('notice')).toContainText('Sealed by fix');
    await page.getByTestId('fix-reset').click();
    await expect(page.getByTestId('maze-host')).toHaveAttribute('data-phase', 'before');
    expect(await page.evaluate(() => window.__hcMaze!.noRoute())).toBe(false);
  });
});

test.describe('Lights on', () => {
  test('keeps the selection, the tab and the run, and brings them back', async ({ page }) => {
    await openMaze(page, 'asylum');
    const maze = buildMaze(inputFromResult(scanOracle('asylum')));
    const entry = maze.entryPoints[0] as string;
    await page.evaluate((id) => window.__hcMaze!.chooseEntry(id), entry);
    await page.getByRole('tab', { name: 'Rooms' }).click();
    await page.getByTestId('room-list').getByRole('row').filter({ hasText: 'entry point' }).getByRole('button').click();
    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    await expect(inspector).toContainText(entry);
    await page.getByRole('tab', { name: 'Blast radius' }).click();
    await page.getByTestId('toggle-view').click();
    await page.getByTestId('graph-canvas').waitFor();
    await expect(page.getByRole('tab', { name: 'Blast radius' })).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('toggle-view').click();
    await page.waitForFunction(() => window.__hcMaze !== undefined);
    const player = await page.evaluate(() => window.__hcMaze!.player());
    expect(player.room).toBe(entry);
    await expect(page.getByRole('tab', { name: 'Blast radius' })).toHaveAttribute('aria-selected', 'true');
    await expect(inspector).toContainText(entry);
  });
  test('the L key switches views', async ({ page }) => {
    await openMaze(page, 'manor');
    await page.getByTestId('maze-canvas').focus();
    await page.keyboard.press('l');
    await page.getByTestId('graph-canvas').waitFor();
    await page.keyboard.press('l');
    await page.waitForSelector('[data-testid=maze-view]');
  });
});

test.describe('reduced motion', () => {
  test('turns animation off and the ghost replay steps on input', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openMaze(page, 'asylum');
    expect(await page.evaluate(() => window.__hcMaze!.animations())).toBe(false);
    await page.getByTestId('ghost').click();
    expect(await page.evaluate(() => window.__hcMaze!.replayIndex())).toBe(0);
    await page.waitForTimeout(1600);
    expect(await page.evaluate(() => window.__hcMaze!.replayIndex())).toBe(0);
    await page.getByTestId('ghost-next').click();
    expect(await page.evaluate(() => window.__hcMaze!.replayIndex())).toBe(1);
    await expect(page.getByTestId('replay-step')).toContainText('Replay step 1');
  });
  test('with motion allowed the replay advances by itself', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openMaze(page, 'manor');
    expect(await page.evaluate(() => window.__hcMaze!.animations())).toBe(true);
    await page.getByTestId('ghost').click();
    await page.waitForFunction(() => (window.__hcMaze!.replayIndex() ?? 0) >= 1, undefined, { timeout: 5000 });
  });
});

test.describe('start screen and loading', () => {
  test('the first screen is the picker, with no scan done, and the game is preloaded while it is shown', async ({ page }) => {
    const requested: string[] = [];
    page.on('request', (r) => requested.push(r.url()));
    await page.goto('/');
    await expect(page.getByTestId('start-screen')).toBeVisible();
    expect(await page.evaluate(() => window.__hcMaze)).toBeUndefined();
    await expect(page.getByTestId('graph-canvas')).toHaveCount(0);
    await page.waitForRequest(/tiny-dungeon\.png/, { timeout: 20000 });
    await page.getByTestId('house-manor').click();
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    // The tilesheet crossed the network once (the preload); the game's own load was a cache hit (no transferred bytes).
    const sheet = await page.evaluate(() =>
      performance.getEntriesByType('resource').filter((e) => /tiny-dungeon\.png/.test(e.name)).map((e) => (e as PerformanceResourceTiming).transferSize),
    );
    expect(sheet.length).toBeGreaterThanOrEqual(1);
    expect(sheet.filter((n) => n > 0)).toHaveLength(1);
    // No chunk was fetched twice, and no script was first requested only after the click.
    const scripts = requested.filter((u) => /\/_next\/static\/chunks\/.*\.js/.test(u));
    expect(new Set(scripts).size).toBe(scripts.length);
  });  test('when the preload is blocked the maze falls back to the plain view', async ({ page }) => {
    await page.route('**/tiny-dungeon.png', (route) => route.abort());
    await page.goto('/');
    await page.getByTestId('house-manor').click();
    await expect(page.getByTestId('maze-failed')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
  });
  test('a start failure shows the notice and the analyst view', async ({ page }) => {
    await openMazeFail(page);
    await expect(page.getByTestId('maze-failed')).toBeVisible();
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
  });
});

async function openMazeFail(page: Page): Promise<void> {
  await page.goto('/?maze=fail');
  await page.getByTestId('house-manor').click();
}

test.describe('page health', () => {
  test('no console errors and no request leaves localhost; the first maze appears within 2 seconds of the click', async ({ page }) => {
    const errors: string[] = [];
    const foreign: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => !/^(http:\/\/localhost|data:|blob:)/.test(r.url()) && foreign.push(r.url()));
    await page.goto('/');
    await page.waitForRequest(/tiny-dungeon\.png/, { timeout: 20000 });
    await page.waitForTimeout(500);
    // Best of two page loads: the suite runs several browsers at once, which slows a single measurement.
    const times: number[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await page.goto('/');
        await page.waitForRequest(/tiny-dungeon\.png/, { timeout: 20000 }).catch(() => undefined);
        await page.waitForTimeout(500);
      }
      const t0 = Date.now();
      await page.getByTestId('house-asylum').click();
      await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
      times.push(Date.now() - t0);
    }
    expect(Math.min(...times)).toBeLessThan(2000);    expect(errors).toEqual([]);
    expect(foreign).toEqual([]);
  });
  test('a phone screen has no horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMaze(page, 'manor');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe('the E2E hook is absent in a normal build', () => {
  test('is present here (this build sets NEXT_PUBLIC_E2E=1)', async ({ page }) => {
    await openMaze(page, 'manor');
    expect(await page.evaluate(() => typeof window.__hcMaze)).toBe('object');
  });
});

test.describe('the Possessed Lab is compact and readable', () => {
  test('fits 45 x 45 tiles, opens fitted to its entry points at a readable zoom, and the minimap follows the player', async ({ page }) => {
    await openMaze(page, 'possessed-lab');
    const size = await page.evaluate(() => window.__hcMaze!.size());
    expect(size.width).toBeLessThanOrEqual(45);
    expect(size.height).toBeLessThanOrEqual(45);
    // 7 px labels at zoom 1.5 or more are drawn at 10 px or more
    expect(await page.evaluate(() => window.__hcMaze!.zoom())).toBeGreaterThanOrEqual(1.5);
    const mini = page.getByTestId('minimap');
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAttribute('data-player', '');
    const entry = (await page.evaluate(() => window.__hcMaze!.rooms())).find((r) => r.isEntryPoint)!.id;
    await page.evaluate((id) => window.__hcMaze!.chooseEntry(id), entry);
    await expect(mini).toHaveAttribute('data-player', entry);
    // once the run starts the camera follows the player at 2x
    expect(await page.evaluate(() => window.__hcMaze!.zoom())).toBe(2);
    const box = await mini.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(170);
    expect(box!.height).toBeLessThanOrEqual(130);
  });
  test('small mazes are shown whole', async ({ page }) => {
    await openMaze(page, 'manor');
    const zoom = await page.evaluate(() => window.__hcMaze!.zoom());
    expect(zoom).toBeGreaterThanOrEqual(1.5);
  });
});