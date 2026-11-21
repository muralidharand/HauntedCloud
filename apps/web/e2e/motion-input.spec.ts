import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { scanOracle } from './helpers';

// Motion ON (the "motion" project). Animations show state changes; they never block input or decide anything.
const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const maze = buildMaze(inputFromResult(scanOracle('asylum')));
const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
const keysForPath = (): Direction[] => {
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  const keys: Direction[] = [];
  for (const next of nodes.slice(1)) {
    keys.push((['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, run, d)?.corridor.to === next) as Direction);
    run = step(maze, run, { type: 'move', room: next });
  }
  return keys;
};
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-asylum').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

test('motion is on in this project', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__hcMaze!.reducedMotion())).toBe(false);
});

test('keys pressed during a walk finish it and move on: the final room is the Model\'s, with no waiting between presses', async ({ page }) => {
  await open(page);
  await page.getByTestId(`enter-${nodes[0]}`).click();
  let sawMotion = false;
  for (const key of keysForPath()) {
    await page.keyboard.press(KEY[key]); // no wait: the previous walk, key flight or flash is still running
    if ((await page.evaluate(() => window.__hcMaze!.animating())) > 0) sawMotion = true;
  }
  expect(sawMotion, 'some effect was running while keys were pressed').toBe(true);
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.player().status)).toBe('won');
  expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBe(nodes[nodes.length - 1]);
  const score = await page.evaluate(() => window.__hcMaze!.score());
  expect(score.weight).toBe(maze.par);
  await expect(page.getByTestId('win-panel')).toBeVisible();
  // Everything settles by itself, and the numbers on screen are the Model's.
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.animating()), { timeout: 8000 }).toBe(0);
  await expect(page.getByTestId('win-panel')).toContainText(`Your weight is ${maze.par}`);
  await expect(page.getByTestId('rating-stamp')).toHaveText('perfect');
});

test('a key press settles running effects at once', async ({ page }) => {
  await open(page);
  await page.getByTestId(`enter-${nodes[0]}`).click();
  await page.keyboard.press(KEY[keysForPath()[0] as Direction]);
  expect(await page.evaluate(() => window.__hcMaze!.animating())).toBeGreaterThan(0);
  await page.getByTestId('restart').click(); // an action: every running effect ends first
  expect(await page.evaluate(() => window.__hcMaze!.player().room)).toBeNull();
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.animating())).toBe(0);
});

test('the cursed key flashes at most 3 times in a second and shows its toast', async ({ page }) => {
  await open(page);
  await page.getByTestId(`enter-${nodes[0]}`).click();
  for (const key of keysForPath()) await page.keyboard.press(KEY[key]);
  await expect(page.getByTestId('toast').first()).toContainText('Privilege escalation: a normal token became admin.');
  expect(await page.locator('[data-testid=flash]').count()).toBeLessThanOrEqual(3);
});
