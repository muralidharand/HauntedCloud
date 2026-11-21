import { expect, test, type Page } from '@playwright/test';
import { inputFromResult } from '../src/game/model/engine-input';
import { buildMaze } from '../src/game/model/layout';
import { scanOracle, type HouseName } from './helpers';

async function openMaze(page: Page, house: HouseName, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.getByTestId(`house-${house}`).click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

test.describe('plain-language tips on the HUD', () => {
  test('hovering and focusing HUD items shows what they mean, with an "In the cloud" line', async ({ page }) => {
    await openMaze(page, 'manor');
    const cases: [string, RegExp][] = [
      ['hud-score', /Effort your route took/],
      ['key-ring', /A stolen credential/],
      ['restart', /Start the run again/],
      ['ghost', /Replays the engine's top attack path/],
      ['blast-toggle', /Blast radius/],
      ['how-to-play', /three intro cards/],
    ];
    for (const [id, text] of cases) {
      await page.getByTestId(id).hover();
      await expect(page.getByTestId('tip-bubble'), id).toContainText(text);
      await page.mouse.move(0, 0);
      await expect(page.getByTestId('tip-bubble')).toHaveCount(0);
    }
    await page.getByTestId('hud-score').hover();
    await expect(page.getByTestId('tip-bubble')).toContainText('In the cloud:');
    // The route line: three separate tips.
    for (const [text, id] of [['Not seen', 'first-seen'], ['Stealth', 'stealth'], ['Visibility', 'visibility']] as const) {
      await page.getByTestId('hud-first-seen').locator(`[data-tip=${id}]`).hover();
      await expect(page.getByTestId('tip-bubble'), text).toHaveAttribute('data-tip-id', id);
    }
    await page.getByTestId('hud-hidden').locator('[data-tip=rooms-not-shown]').hover();
    await expect(page.getByTestId('tip-bubble')).toContainText('Parts of the cloud outside the maze');
    // Keyboard: Tab to a button shows its tip, Escape closes it.
    await page.mouse.move(0, 0);
    await page.getByTestId('restart').focus();
    await page.keyboard.press('Tab'); // moves on, then back
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByTestId('tip-bubble')).toContainText('Start the run again');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tip-bubble')).toHaveCount(0);
  });

  test('every tip also reaches screen readers (aria-describedby) whether or not it is open', async ({ page }) => {
    await openMaze(page, 'manor');
    const missing = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of document.querySelectorAll('[data-testid=hud] [data-tip]')) {
        const child = el.firstElementChild as HTMLElement | null;
        const ids = (child?.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
        if (!ids.some((id) => (document.getElementById(id)?.textContent ?? '').length > 10)) bad.push(el.getAttribute('data-tip') ?? '?');
      }
      return bad;
    });
    expect(missing).toEqual([]);
  });
});

test.describe('room names are never cut without a tip', () => {
  for (const house of ['manor', 'asylum', 'possessed-lab'] as const) {
    test(`${house}: hovering any room shows its full name`, async ({ page }) => {
      await openMaze(page, house, '?reveal=all');
      const maze = buildMaze(inputFromResult(scanOracle(house)));
      await page.evaluate(() => window.__hcMaze!.viewAll());
      await page.waitForTimeout(300);
      for (const room of maze.rooms.values()) {
        const pos = await page.evaluate((id) => window.__hcMaze!.pagePosition(id), room.id);
        expect(pos, room.id).not.toBeNull();
        await page.mouse.move(pos!.x, pos!.y);
        await expect(page.getByTestId('canvas-tip-name'), room.id).toContainText(room.name);
      }
    });
  }
  test('a tip never names a room hidden by the fog', async ({ page }) => {
    await openMaze(page, 'asylum');
    const rooms = await page.evaluate(() => window.__hcMaze!.rooms());
    const hidden = rooms.find((r) => !r.revealed);
    expect(hidden).toBeDefined();
    await page.evaluate(() => window.__hcMaze!.viewAll());
    await page.waitForTimeout(300);
    const pos = await page.evaluate((id) => window.__hcMaze!.pagePosition(id), hidden!.id);
    await page.mouse.move(pos!.x, pos!.y);
    await page.waitForTimeout(200);
    await expect(page.getByTestId('canvas-tip')).toHaveCount(0);
  });
});

test.describe('plurals', () => {
  test('the counts under the HUD read correctly', async ({ page }) => {
    await openMaze(page, 'manor');
    const text = await page.getByTestId('hud-hidden').evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.sr-only').forEach((n) => n.remove());
      return copy.textContent ?? '';
    });
    expect(text).toMatch(/\b3 rooms not shown\./);
    expect(text).toMatch(/\b1 bridge not shown\./);
    expect(text).not.toMatch(/\b1 (rooms|bridges|paths|links)\b/);
  });
});
