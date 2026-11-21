import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { scanOracle, type HouseName } from './helpers';

// The intro has been seen; the coach marks have not.
const origin = new URL(process.env.HC_E2E_URL ?? 'http://localhost:3200').origin;
test.use({ storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'hauntedcloud:intro-seen:v1', value: '1' }] }] } });

const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const maze = buildMaze(inputFromResult(scanOracle('manor')));
const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');

async function open(page: Page, house: HouseName): Promise<void> {
  await page.goto('/');
  await page.getByTestId(`house-${house}`).click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}
async function moveTo(page: Page, index: number): Promise<void> {
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  for (const n of nodes.slice(1, index)) run = step(maze, run, { type: 'move', room: n });
  const next = nodes[index] as string;
  const dir = (['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, run, d)?.corridor.to === next) as Direction;
  await page.keyboard.press(KEY[dir]);
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.player().room)).toBe(next);
}
const mark = (page: Page) => page.getByTestId('coach-mark');
const coachFlag = (page: Page) => page.evaluate(() => window.localStorage.getItem('hauntedcloud:coach-seen:v1'));

test.describe('first Manor run: coach marks', () => {
  test('door, key, pumpkin and "Now seal it", in order, each when its moment comes', async ({ page }) => {
    await open(page, 'manor');
    await expect(mark(page)).toHaveAttribute('data-mark', 'door');
    await expect(mark(page)).toContainText('haunted door: a service anyone on the internet can reach');
    // The mark does not block the game: the door can be entered with it on screen.
    await page.getByTestId(`enter-${nodes[0]}`).click();
    await expect(mark(page)).toHaveCount(0); // the player went ahead: the door mark is dropped
    await moveTo(page, 1); // the role: a skeleton key
    await expect(mark(page)).toHaveAttribute('data-mark', 'key-ring');
    await expect(mark(page)).toContainText('A skeleton key is a stolen credential');
    await page.getByTestId('coach-next').click();
    await expect(mark(page)).toHaveAttribute('data-mark', 'pumpkin');
    await expect(mark(page)).toContainText('golden pumpkin is the data an attacker wants');
    // Off screen, the mark points at the canvas edge with an arrow toward the pumpkin; on screen, at the room, with no arrow.
    const jewel = maze.crownJewels[0] as string;
    const where = await page.evaluate((id) => window.__hcMaze!.pagePosition(id), jewel);
    const canvas = (await page.getByTestId('maze-canvas').boundingBox())!;
    const outside = where!.x < canvas.x || where!.x > canvas.x + canvas.width || where!.y < canvas.y || where!.y > canvas.y + canvas.height;
    await expect(page.getByTestId('coach-edge-arrow')).toHaveCount(outside ? 1 : 0);
    await expect(page.getByTestId('coach-offscreen')).toHaveCount(outside ? 1 : 0);
    const outline = (await page.getByTestId('coach-outline').boundingBox())!;
    expect(outline.y).toBeGreaterThanOrEqual(canvas.y - 8); // never on the HUD
    if (outside) {
      // The arrow points toward the room: the room is on the side the arrow faces.
      const angle = await page.getByTestId('coach-edge-arrow').evaluate((el) => parseFloat(/rotate\((-?[\d.]+)deg\)/.exec((el as SVGElement).style.transform)?.[1] ?? 'NaN'));
      const ax = outline.x + outline.width / 2;
      const ay = outline.y + outline.height / 2;
      const want = (Math.atan2(where!.y - ay, where!.x - ax) * 180) / Math.PI;
      expect(Math.abs(((angle - want + 540) % 360) - 180)).toBeLessThan(20);
    }
    await page.getByTestId('coach-next').click();
    await expect(mark(page)).toHaveCount(0);
    await moveTo(page, 2); // the crown jewel
    await expect(mark(page)).toHaveAttribute('data-mark', 'seal');
    await expect(mark(page)).toContainText('this button opens the cheapest fix');
    const box = await page.getByTestId('seal-it').boundingBox();
    const markBox = await mark(page).boundingBox();
    expect(markBox!.y).toBeGreaterThanOrEqual(box!.y + box!.height - 2); // points at the button from below
    await page.getByTestId('coach-next').click();
    await expect(mark(page)).toHaveCount(0);
    expect(await coachFlag(page)).toBe('1');
    // Not again after a reload.
    await page.reload();
    await open(page, 'manor');
    await expect(mark(page)).toHaveCount(0);
  });

  test('Skip tips ends them all and is remembered; Escape dismisses the mark on screen', async ({ page }) => {
    await open(page, 'manor');
    await expect(mark(page)).toHaveAttribute('data-mark', 'door');
    await page.keyboard.press('Escape');
    await expect(mark(page)).toHaveCount(0);
    expect(await coachFlag(page)).toBeNull(); // only one mark was dismissed
    await page.getByTestId('restart').click();
    await page.getByTestId(`enter-${nodes[0]}`).click();
    await moveTo(page, 1);
    await expect(mark(page)).toHaveAttribute('data-mark', 'key-ring');
    await page.getByTestId('coach-skip').click();
    await expect(mark(page)).toHaveCount(0);
    expect(await coachFlag(page)).toBe('1');
  });

  test('other houses show no coach marks', async ({ page }) => {
    await open(page, 'asylum');
    await expect(mark(page)).toHaveCount(0);
  });

  test('Replay tutorial brings the intro and the marks back', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('hauntedcloud:coach-seen:v1', '1'));
    await open(page, 'manor');
    await expect(mark(page)).toHaveCount(0);
    await page.getByTestId('how-to-play').click();
    await page.getByTestId('replay-tutorial').click();
    await expect(page.getByTestId('intro-card')).toHaveText('You are the attacker.');
    await page.getByTestId('intro-skip').click();
    await expect(mark(page)).toHaveAttribute('data-mark', 'door');
  });
});

test.describe('Reduce motion toggle', () => {
  test('is a button in the HUD, is remembered, and turns the replay to manual steps', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page, 'manor');
    const toggle = page.getByTestId('reduce-motion');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.__hcMaze!.reducedMotion())).toBe(false);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.__hcMaze!.reducedMotion())).toBe(true);
    expect(await page.evaluate(() => window.localStorage.getItem('hauntedcloud:reduce-motion:v1'))).toBe('1');
    await page.getByTestId('ghost').click();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__hcMaze!.replayIndex())).toBe(0); // no auto-advance with reduced motion
    await page.reload();
    await open(page, 'manor');
    await expect(page.getByTestId('reduce-motion')).toHaveAttribute('aria-pressed', 'true');
  });
});
