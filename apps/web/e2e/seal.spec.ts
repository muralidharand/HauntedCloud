import { expect, test } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { pickExit, type Direction } from '../src/game/model/directions';
import { buildMaze } from '../src/game/model/layout';
import { newRun, step } from '../src/game/model/run';
import { sealTarget } from '../src/game/ui/seal';
import { scanOracle } from './helpers';

const KEY: Record<Direction, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const short = (id: string): string => id.split(':').pop() ?? id;

for (const house of ['asylum', 'manor'] as const) {
  test(`${house}: win with the keyboard, press "Now seal it", and the Fix tab opens on the cheapest choke point of the top route`, async ({ page }) => {
    const maze = buildMaze(inputFromResult(scanOracle(house)));
    const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
    const target = sealTarget(maze);
    expect(target, 'the model finds a step that closes the top path').not.toBeNull();
    await page.goto('/');
    await page.getByTestId(`house-${house}`).click();
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    await page.waitForFunction(() => window.__hcMaze !== undefined);
    await expect(page.getByTestId('goal-line')).toHaveText('Choose a haunted door: something open to the internet.');
    await page.getByTestId(`enter-${nodes[0]}`).click();
    await expect(page.getByTestId('goal-line')).toHaveText('Reach a golden pumpkin.');
    let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    for (const next of nodes.slice(1)) {
      const dir = (['up', 'down', 'left', 'right'] as const).find((d) => pickExit(maze, run, d)?.corridor.to === next) as Direction;
      await page.keyboard.press(KEY[dir]);
      run = step(maze, run, { type: 'move', room: next });
      await expect.poll(() => page.evaluate(() => window.__hcMaze!.player().room)).toBe(next);
    }
    await expect(page.getByTestId('win-panel')).toContainText('You reached the data.');
    await expect(page.getByTestId('goal-line')).toHaveText('You reached the data. Now switch sides and seal the route.');
    await page.getByTestId('seal-it').click();
    await expect(page.getByRole('tab', { name: 'Fix' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('fix-tab')).toHaveAttribute('data-selection', 'choke');
    await expect(page.getByTestId('fix-title')).toContainText(short(target!.from));
    await expect(page.getByTestId('fix-title')).toContainText(short(target!.to));
  });
}
