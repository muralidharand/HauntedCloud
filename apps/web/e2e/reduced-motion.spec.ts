import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { scanOracle } from './helpers';

// Reduced motion (the default project): no effect ever starts, and every final value and text still appears.
const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const maze = buildMaze(inputFromResult(scanOracle('asylum')));
const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-asylum').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

test.describe('reduced motion: no tweens, no flash, no particles; the text and numbers still appear', () => {
  test('a full run to the win starts no running effect, flash or key flight, and the cursed-key toast and win numbers are shown', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => window.__hcMaze!.reducedMotion())).toBe(true);
    await page.getByTestId(`enter-${nodes[0]}`).click();
    let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    let busiest = 0;
    for (const next of nodes.slice(1)) {
      const dir = (['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, run, d)?.corridor.to === next) as Direction;
      await page.keyboard.press(KEY[dir]);
      run = step(maze, run, { type: 'move', room: next });
      await expect.poll(() => page.evaluate(() => window.__hcMaze!.player().room)).toBe(next);
      busiest = Math.max(busiest, await page.evaluate(() => window.__hcMaze!.tweens()));
      expect(await page.locator('[data-testid=key-flight], [data-testid=flash]').count()).toBe(0);
    }
    expect(busiest).toBe(0);
    await expect(page.getByTestId('toast').first()).toContainText('Privilege escalation: a normal token became admin.');
    await expect(page.getByTestId('win-panel')).toContainText(`Your weight is ${maze.par}`);
    await expect(page.getByTestId('rating-stamp')).toHaveText('perfect');
  });

  test('a refused move writes its note and changes nothing', async ({ page }) => {
    await open(page);
    await page.getByTestId(`enter-${nodes[0]}`).click();
    const run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    const dead = (['up', 'down', 'left', 'right'] as const).filter((d) => pickExit(maze, run, d) === null);
    expect(dead.length, 'a side with no exit').toBeGreaterThan(0);
    const before = await page.evaluate(() => window.__hcMaze!.player());
    for (const d of dead) await page.keyboard.press(KEY[d]);
    const after = await page.evaluate(() => window.__hcMaze!.player());
    expect(after.room).toBe(before.room);
    expect(after.visited).toEqual(before.visited);
    await expect(page.getByTestId('notice')).toContainText('No way out on that side.');
    expect(await page.evaluate(() => window.__hcMaze!.animating())).toBe(0);
  });
  test('the Reduce motion toggle turns effects off at once, and off again', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page);
    await page.getByTestId('reduce-motion').click();
    expect(await page.evaluate(() => window.__hcMaze!.reducedMotion())).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
    await page.getByTestId('reduce-motion').click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'false');
  });
});
