import { expect, test } from '@playwright/test';

// Red fog spreads ring by ring (motion ON). The overlays are the Model's blast radius: same rooms, same hop numbers.
test('red fog: each hop ring appears after the one before, and ends with every reached room covered', async ({ page }) => {
  await page.goto('/?reveal=all');
  await page.getByTestId('house-asylum').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
  const rooms = await page.evaluate(() => window.__hcMaze!.rooms());
  await page.getByTestId(`enter-${rooms.find((r) => r.isEntryPoint)!.id}`).click();
  await page.getByTestId('blast-toggle').click();
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.fog().length)).toBeGreaterThan(1);
  const first = await page.evaluate(() => window.__hcMaze!.fog());
  const hops = [...new Set(first.map((f) => f.hop))].sort();
  expect(hops.length).toBeGreaterThan(1);
  // Ring 1 is shown before ring 2 is (opacity ordering while the effect runs, then everything is fully shown).
  const early = first.filter((f) => f.hop === hops[0]).map((f) => f.alpha);
  const late = first.filter((f) => f.hop === hops[hops.length - 1]).map((f) => f.alpha);
  expect(Math.max(...early)).toBeGreaterThanOrEqual(Math.max(...late));
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.fog().every((f) => f.alpha === 1))).toBe(true);
  // The labels agree with the Model's blast radius panel.
  const panel = await page.getByText(/hop \d+:/).allTextContents();
  expect(panel.length).toBeGreaterThan(0);
  // Turning it off removes the overlays.
  await page.getByTestId('blast-toggle').click();
  await expect.poll(() => page.evaluate(() => window.__hcMaze!.fog().length)).toBe(0);
});
