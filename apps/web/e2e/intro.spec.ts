import { expect, test, type Page } from '@playwright/test';

// A browser that has never seen the game: the config's "already seen" storage is replaced by an empty one.
test.use({ storageState: { cookies: [], origins: [] } });

const CARDS = [
  'You are the attacker.',
  'Start at a haunted door: something open to the internet.',
  'Reach a golden pumpkin: sensitive data. Then switch sides and seal the route.',
];
async function openManor(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
}
const flags = (page: Page) =>
  page.evaluate(() => ({ intro: window.localStorage.getItem('hauntedcloud:intro-seen:v1'), coach: window.localStorage.getItem('hauntedcloud:coach-seen:v1') }));

test.describe('first-run intro', () => {
  test('shows the three cards on a first run, in order, and Start ends it', async ({ page }) => {
    await openManor(page);
    const dialog = page.getByTestId('intro-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[0] as string);
    await expect(page.getByTestId('intro-back')).toBeDisabled();
    await page.getByTestId('intro-next').click();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[1] as string);
    await page.getByTestId('intro-next').click();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[2] as string);
    await expect(page.getByTestId('intro-next')).toHaveText('Start');
    await page.getByTestId('intro-back').click();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[1] as string);
    await page.getByTestId('intro-next').click();
    await page.getByTestId('intro-next').click();
    await expect(dialog).toBeHidden();
    expect((await flags(page)).intro).toBe('1');
    // The intro does not start the run.
    expect(await page.evaluate(() => window.__hcMaze!.player().status)).toBe('choosing');
    await expect.poll(() => page.evaluate(() => window.__hcMaze!.focus())).toBe('maze-canvas');
  });

  test('Skip hides it, and it is not shown again after a reload', async ({ page }) => {
    await openManor(page);
    await page.getByTestId('intro-skip').click();
    await expect(page.getByTestId('intro-dialog')).toBeHidden();
    await page.reload();
    await page.getByTestId('house-manor').click();
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    await expect(page.getByTestId('intro-dialog')).toBeHidden();
  });

  test('Escape skips, arrow keys move between cards', async ({ page }) => {
    await openManor(page);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[1] as string);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[0] as string);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('intro-dialog')).toBeHidden();
    expect((await flags(page)).intro).toBe('1');
  });

  test('How to play reopens it; Replay tutorial clears both flags and starts again at card 1', async ({ page }) => {
    await openManor(page);
    await page.getByTestId('intro-skip').click();
    await page.evaluate(() => window.localStorage.setItem('hauntedcloud:coach-seen:v1', '1'));
    await page.getByTestId('how-to-play').click();
    await expect(page.getByTestId('intro-dialog')).toBeVisible();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[0] as string);
    await expect(page.getByTestId('glossary')).toContainText('What the words on screen mean');
    await page.getByTestId('intro-next').click();
    await page.getByTestId('replay-tutorial').click();
    await expect(page.getByTestId('intro-card')).toHaveText(CARDS[0] as string);
    expect(await flags(page)).toEqual({ intro: null, coach: null });
    await page.getByTestId('intro-skip').click();
    expect((await flags(page)).intro).toBe('1');
  });

  test('works when storage throws: shown once per page load, nothing breaks', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const fail = (): never => {
        throw new DOMException('blocked', 'SecurityError');
      };
      Storage.prototype.getItem = fail;
      Storage.prototype.setItem = fail;
      Storage.prototype.removeItem = fail;
    });
    await openManor(page);
    await expect(page.getByTestId('intro-dialog')).toBeVisible();
    await page.getByTestId('intro-skip').click();
    await expect(page.getByTestId('intro-dialog')).toBeHidden();
    await page.getByTestId('how-to-play').click();
    await expect(page.getByTestId('intro-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });
});
