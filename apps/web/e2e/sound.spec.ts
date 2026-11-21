import { expect, test } from '@playwright/test';

// Sound: off by default, nothing downloaded until it is turned on; the choice is remembered.
test('Sound is off by default, loads nothing until turned on, then fetches the four files and stays on after a reload', async ({ page }) => {
  const sfx: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/game/sfx/')) sfx.push(new URL(r.url()).pathname);
  });
  await page.goto('/');
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  const toggle = page.getByTestId('sound-toggle');
  await expect(toggle).toHaveText('Sound off');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const door = (await page.evaluate(() => window.__hcMaze!.rooms())).find((r) => r.isEntryPoint)!;
  await page.getByTestId(`enter-${door.id}`).click();
  await page.keyboard.press('ArrowDown');
  expect(sfx).toEqual([]);
  await toggle.click();
  await expect(toggle).toHaveText('Sound on');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => [...new Set(sfx)].sort()).toEqual(['/game/sfx/alarm.ogg', '/game/sfx/footstep.ogg', '/game/sfx/key.ogg', '/game/sfx/ward.ogg']);
  expect(await page.evaluate(() => window.localStorage.getItem('hauntedcloud:sound:v1'))).toBe('1');
  await page.reload();
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await expect(page.getByTestId('sound-toggle')).toHaveText('Sound on');
  await page.getByTestId('sound-toggle').click();
  await expect(page.getByTestId('sound-toggle')).toHaveText('Sound off');
});
