import { expect, test, type Page } from '@playwright/test';
import { MAX_FILE_BYTES } from '@hauntedcloud/engine';
import { bigPlan, gotoAnalyst, HOUSES, oracle, readPlanText, waitForGraph, type HouseName } from './helpers';

async function open(page: Page): Promise<void> {
  await gotoAnalyst(page, 'manor');
  await waitForGraph(page, oracle('manor').nodes);
}

async function pickHouse(page: Page, house: HouseName): Promise<void> {
  await page.getByLabel('Sample cloud').selectOption(house);
  await waitForGraph(page, oracle(house).nodes);
}

async function upload(page: Page, name: string, content: string | Buffer): Promise<void> {
  await page.getByTestId('upload-input').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: typeof content === 'string' ? Buffer.from(content) : content,
  });
}

test.describe('houses', () => {
  for (const house of HOUSES) {
    test(`${house} loads and its node count matches buildGraph`, async ({ page }) => {
      const expected = oracle(house);
      await open(page);
      await pickHouse(page, house);
      await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-node-count', String(expected.nodes));
      await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-edge-count', String(expected.edges));
      await expect(page.getByTestId('count-nodes')).toHaveText(String(expected.nodes));
      await expect(page.getByTestId('count-edges')).toHaveText(String(expected.edges));
      await expect(page.getByTestId('source-label')).toContainText(house);
    });
  }

  test('the test hook exists in the e2e build and the first screen has no console errors or third-party requests', async ({ page, baseURL }) => {
    const errors: string[] = [];
    const foreign: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      const url = r.url();
      if (!url.startsWith('data:') && !url.startsWith('blob:') && !url.startsWith(baseURL!)) foreign.push(url);
    });
    await open(page);
    for (const house of HOUSES) await pickHouse(page, house);
    expect(await page.evaluate(() => typeof window.__hcTest)).toBe('object');
    expect(errors).toEqual([]);
    expect(foreign).toEqual([]);
  });
});

test.describe('selection', () => {
  test('a node picked from the list opens its details', async ({ page }) => {
    await open(page);
    await page.locator('[data-node-id="compute:aws_instance.web"]').click();
    await expect(page.getByTestId('details-name')).toHaveText('manor-web');
    await expect(page.getByTestId('details-type')).toHaveText('compute');
    await expect(page.getByText('Entry point', { exact: true })).toBeVisible();
  });

  test('clicking a node on the canvas opens its details', async ({ page }) => {
    await open(page);
    const position = await page.evaluate(() => window.__hcTest!.renderedPosition('compute:aws_instance.web'));
    expect(position).not.toBeNull();
    await page.mouse.click(position!.x, position!.y);
    await expect(page.getByTestId('details-name')).toHaveText('manor-web');
    await expect(page.getByTestId('details-type')).toHaveText('compute');
  });

  test('clicking the empty canvas clears the selection', async ({ page }) => {
    await open(page);
    await page.locator('[data-node-id="compute:aws_instance.web"]').click();
    await expect(page.getByTestId('details-name')).toBeVisible();
    const box = (await page.getByTestId('graph-canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width - 20, box.y + 20);
    await expect(page.getByTestId('details-hint')).toBeVisible();
  });

  test('an edge opens its details with evidence', async ({ page }) => {
    await open(page);
    await page.locator('[data-node-id="compute:aws_instance.web"]').click();
    await page.getByTestId('edge-button').first().click();
    await expect(page.getByTestId('edge-details')).toBeVisible();
    await expect(page.getByTestId('evidence-statement')).not.toBeEmpty();
  });
});

test.describe('uploads', () => {
  test('malformed files show diagnostics, keep the old graph and do not crash', async ({ page }) => {
    await open(page);
    const manor = oracle('manor').nodes;

    await upload(page, 'broken.json', '{ this is not json');
    await expect(page.getByTestId('diagnostics-drawer')).toBeVisible();
    await expect(page.getByTestId('diagnostics-failure')).toContainText('broken.json');
    await expect(page.locator('[data-testid=diagnostic][data-severity=error]').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-node-count', String(manor));

    await upload(page, 'not-a-plan.json', JSON.stringify({ hello: 'world' }));
    await expect(page.getByTestId('diagnostics-drawer')).toBeVisible();
    await expect(page.locator('[data-testid=diagnostic][data-severity=error]').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('source-label')).toContainText('manor');

    await pickHouse(page, 'asylum');
    await expect(page.getByTestId('count-nodes')).toHaveText(String(oracle('asylum').nodes));
  });

  test('a valid upload replaces the graph and shows the file name as text', async ({ page }) => {
    await open(page);
    const name = '<b>my-plan</b>.json';
    await upload(page, name, readPlanText('asylum'));
    await waitForGraph(page, oracle('asylum').nodes);
    await expect(page.getByTestId('source-label')).toContainText(name);
    expect(await page.locator('header b').count()).toBe(0);
  });

  test('a sensitive plan value never reaches the page', async ({ page }) => {
    const secrets = ['EXAMPLE-NOT-A-REAL-PASSWORD', 'EXAMPLE-PARTNER-KEY-NOT-REAL'];
    for (const house of ['asylum', 'possessed-lab'] as const) {
      await open(page);
      await upload(page, `${house}-copy.json`, readPlanText(house));
      await waitForGraph(page, oracle(house).nodes);

      const check = async (): Promise<void> => {
        const html = await page.content();
        const text = await page.evaluate(() => document.body.innerText);
        for (const secret of secrets) {
          expect(html).not.toContain(secret);
          expect(text).not.toContain(secret);
        }
      };
      await check();
      await page.getByTestId('open-diagnostics').click();
      await check();
      await page.keyboard.press('Escape');

      const ids = await page.locator('[data-testid=node-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-node-id')!));
      for (const id of ids) {
        await page.locator(`[data-node-id="${id}"]`).click();
        const edgeCount = await page.getByTestId('edge-button').count();
        for (let i = 0; i < edgeCount; i++) {
          await page.getByTestId('edge-button').nth(i).click();
          await check();
          await page.locator(`[data-node-id="${id}"]`).click();
        }
        await check();
      }
    }
  });

  test('a file over the size limit is refused with a diagnostic naming the limit', async ({ page }) => {
    await open(page);
    await upload(page, 'huge.json', Buffer.alloc(MAX_FILE_BYTES + 1, 32));
    await expect(page.getByTestId('diagnostics-drawer')).toBeVisible();
    await expect(page.getByTestId('diagnostics-failure')).toContainText('20 MB');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('source-label')).toContainText('manor');
  });

  test('a 500 resource plan loads and renders in under 3 seconds', async ({ page }) => {
    await open(page);
    const started = Date.now();
    await upload(page, 'big.json', bigPlan(500));
    await waitForGraph(page, 501); // 500 resources plus the internet node
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

test.describe('keyboard', () => {
  test('every control is reachable with Tab and rows open with Enter', async ({ page }) => {
    await open(page);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      seen.add(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return el ? el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.id || el.tagName : '';
        }),
      );
    }
    for (const expected of ['upload-input', 'open-diagnostics', 'node-row']) expect([...seen]).toContain(expected);
    expect(await page.evaluate(() => document.querySelectorAll('select').length)).toBeGreaterThan(0);

    await page.locator('[data-testid=node-row]').nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('details-name')).toBeVisible();
  });

  test('the diagnostics drawer opens from the keyboard, closes with Escape and returns focus', async ({ page }) => {
    await open(page);
    const button = page.getByTestId('open-diagnostics');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('diagnostics-drawer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('diagnostics-drawer')).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('inspector tabs move with the arrow keys', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Details' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Attack paths' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('panel-attack-paths')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('panel-blast-radius')).toBeVisible();
  });
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('no horizontal scroll, and the inspector opens as a closable sheet', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByTestId('open-nodes').click();
    await expect(page.getByTestId('nodes-sheet')).toBeVisible();
    await page.locator('[data-testid=nodes-sheet] [data-testid=node-row]').nth(1).click();
    await expect(page.getByTestId('inspector-sheet')).toBeVisible();
    await expect(page.getByTestId('nodes-sheet')).toBeHidden();
    await expect(page.getByTestId('details-name')).toBeVisible();

    await page.getByTestId('inspector-sheet').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('inspector-sheet')).toBeHidden();
    await expect(page.getByTestId('details-hint')).toHaveCount(0);

    await page.getByTestId('open-inspector').click();
    await expect(page.getByTestId('inspector-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inspector-sheet')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('tapping a node on the canvas opens the inspector sheet', async ({ page }) => {
    await open(page);
    const position = await page.evaluate(() => window.__hcTest!.renderedPosition('compute:aws_instance.web'));
    await page.mouse.click(position!.x, position!.y);
    await expect(page.getByTestId('inspector-sheet')).toBeVisible();
    await expect(page.getByTestId('details-name')).toHaveText('manor-web');
  });

  test('touch targets are at least 44 px', async ({ page }) => {
    await open(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, select, summary, label:has(input)')]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .filter((el) => el.getBoundingClientRect().height < 43.5 || el.getBoundingClientRect().width < 43.5)
        .map((el) => `${el.tagName}:${(el.textContent ?? '').trim().slice(0, 20)}`),
    );
    expect(small).toEqual([]);
  });
});

test.describe('normal build', () => {
  test('the production build contains no test hook', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const root = fileURLToPath(new URL('../.next/static', import.meta.url));
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => (statSync(path.join(dir, n)).isDirectory() ? files(path.join(dir, n)) : [path.join(dir, n)]));
    const js = files(root).filter((f) => f.endsWith('.js'));
    expect(js.length).toBeGreaterThan(0);
    for (const f of js) {
      const text = readFileSync(f, 'utf8');
      expect(text).not.toContain('__hcTest');
      expect(text).not.toContain('__hcMaze');
    }
  });
});
