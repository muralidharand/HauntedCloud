import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { scanOracle } from './helpers';
// Real flow, real clicks. Focus is never placed with `.focus()`: the test clicks the same controls a player clicks and then
// presses keys. (The older keyboard test calls `.focus()` on the maze first, which hides the bug this file guards against.)
const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const maze = buildMaze(inputFromResult(scanOracle('manor')));
const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
async function openManor(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}
const room = (page: Page): Promise<string | null> => page.evaluate(() => window.__hcMaze!.player().room);
/** Walk to the first room of the top path with the real "Enter through" button. */
async function enterThrough(page: Page): Promise<void> {
  await page.getByTestId(`enter-${nodes[0]}`).click();
  expect(await room(page)).toBe(nodes[0]);
}
/** Press the key that the model says leads to the next room on the top path, and check the marker moved there. */
async function pressToward(page: Page, from: number): Promise<void> {
  const run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  let current = run;
  for (const next of nodes.slice(1, from)) current = step(maze, current, { type: 'move', room: next });
  const next = nodes[from] as string;
  const dir = (['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, current, d)?.corridor.to === next);
  expect(dir, `a key that leads to ${next}`).toBeDefined();
  await page.keyboard.press(KEY[dir as Direction]);
  await expect.poll(() => room(page)).toBe(next);
}
const active = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? '');
test.describe('keyboard play after real mouse use (Chrome, no .focus())', () => {
  test('Restart, Enter through, then the movement keys move the marker', async ({ page }) => {
    await openManor(page);
    await page.getByTestId('restart').click();
    expect(await active(page)).toBe('maze-canvas');
    await enterThrough(page);
    expect(await active(page)).toBe('maze-canvas');
    await pressToward(page, 1);
  });
  test('after clicking the canvas, a panel tab, and Lights on and off', async ({ page }) => {
    await openManor(page);
    await enterThrough(page);
    // A click on an empty part of the canvas.
    await page.getByTestId('maze-canvas').click({ position: { x: 4, y: 4 } });
    expect(await active(page)).toBe('maze-canvas');
    // A panel tab.
    await page.getByRole('tab', { name: /Move log/ }).click();
    expect(await active(page)).toBe('maze-canvas');
    // Lights on (the plain view) and back to the maze.
    await page.getByTestId('toggle-view').click();
    await page.getByTestId('toggle-view').click();
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    await page.waitForFunction(() => window.__hcMaze !== undefined);
    await expect.poll(() => active(page)).toBe('maze-canvas');
  });
  test('typing in a text field does not move the marker', async ({ page }) => {
    await openManor(page);
    await enterThrough(page);
    // The upload input is a file input, not text; use a temporary text input on the page to stand for any field.
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'scratch';
      input.type = 'text';
      document.body.appendChild(input);
    });
    await page.locator('#scratch').click();
    await page.keyboard.type('wasd');
    expect(await room(page)).toBe(nodes[0]);
  });
});
