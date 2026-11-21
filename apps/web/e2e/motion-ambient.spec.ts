import { expect, test, type Page } from '@playwright/test';

// Ambient layer (atmosphere only). Motion ON project.
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

test('torches flicker above seen rooms and fog drifts; both stop under reduced motion and while the tab is hidden', async ({ page }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.ambient().torches)).toBeGreaterThan(0);
  const seen = (await page.evaluate(() => window.__hcMaze!.rooms())).filter((r) => r.revealed).length;
  expect(await page.evaluate(() => window.__hcMaze!.ambient().torches)).toBe(Math.min(12, seen));
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.ambient().fogEmitting)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.ambient().fogParticles), { timeout: 8000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__hcMaze!.ambient().fogParticles)).toBeLessThanOrEqual(10);
  await expect(page.getByTestId('vignette')).toBeVisible();

  // The tab is hidden: the fog stops making particles.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await page.evaluate(() => window.__hcMaze!.ambient().fogEmitting)).toBe(false);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await page.evaluate(() => window.__hcMaze!.ambient().fogEmitting)).toBe(true);

  // Reduce motion: steady torches, no fog.
  await page.getByTestId('reduce-motion').click();
  await page.getByTestId('restart').click();
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.ambient().fogEmitting)).toBe(false);
  expect(await page.evaluate(() => window.__hcMaze!.ambient().fogParticles)).toBe(0);
  expect(await page.evaluate(() => window.__hcMaze!.tweens())).toBe(0);
});
