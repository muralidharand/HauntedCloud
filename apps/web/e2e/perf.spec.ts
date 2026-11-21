import { expect, test } from '@playwright/test';

// Frame times during a scripted Manor run with motion on. CI prints the numbers and never fails on them; `npm run perf`
// sets HC_PERF_STRICT=1 and fails above PERF_MEDIAN_MS and PERF_P95_MS (game-design.md, "Game feel values").
const PERF_MEDIAN_MS = 20;
const PERF_P95_MS = 33;

test('frame times of a Manor run (reported; strict only with HC_PERF_STRICT=1)', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('house-manor').click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (now: number): void => {
      w.__frames.push(now - last);
      last = now;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const rooms = await page.evaluate(() => window.__hcMaze!.rooms());
  const door = rooms.find((r) => r.isEntryPoint)!;
  await page.getByTestId(`enter-${door.id}`).click();
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowDown']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(450);
  }
  await page.getByTestId('blast-toggle').click();
  await page.waitForTimeout(1500);
  await page.getByTestId('blast-toggle').click();
  await page.getByTestId('ghost').click();
  await page.waitForTimeout(4000);
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames.slice(5);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] as number;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] as number;
  const line = `frames=${frames.length} median=${median.toFixed(1)}ms p95=${p95.toFixed(1)}ms (limits ${PERF_MEDIAN_MS}/${PERF_P95_MS})`;
  console.log(`PERF ${line}`);
  test.info().annotations.push({ type: 'frame-times', description: line });
  expect(frames.length).toBeGreaterThan(60);
  if (process.env.HC_PERF_STRICT === '1') {
    expect(median, line).toBeLessThanOrEqual(PERF_MEDIAN_MS);
    expect(p95, line).toBeLessThanOrEqual(PERF_P95_MS);
  }
});
