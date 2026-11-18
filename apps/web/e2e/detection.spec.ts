import { expect, test, type Page } from '@playwright/test';
import { proposeVisibility, validateFixes } from '@hauntedcloud/engine';
import { firstSeenText, labelText, stealthText } from '../src/analyst/wording';
import { UNLOGGED_MARKER_ALPHA } from '../src/game/model/constants';
import { gotoAnalyst, remediationOracle, scanOracle, waitForGraph, oracle, type HouseName } from './helpers';

// Detection coverage end to end ("Can your logs see the ghost?"). Expected values are computed in this process by
// calling the engine directly; the page must show what the engine returns. No network.
async function openAnalyst(page: Page, house: HouseName): Promise<void> {
  await gotoAnalyst(page, house);
  await waitForGraph(page, oracle(house).nodes);
}
async function openMaze(page: Page, house: HouseName): Promise<void> {
  await page.goto('/');
  await page.getByTestId(`house-${house}`).click();
  await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
  await page.waitForFunction(() => window.__hcMaze !== undefined);
}

const MANOR_FINAL = 'identity:aws_iam_role.web>data:aws_s3_bucket.customers';

test.describe('the Manor: the silent final step, and the fix that makes it visible', () => {
  const house: HouseName = 'manor';
  const result = scanOracle(house);
  const detection = result.detection.paths[0]!;
  const ctx = remediationOracle(house);
  const key = 'identity:aws_iam_role.web|data:aws_s3_bucket.customers';
  const plan = proposeVisibility(ctx, key).plans[0]!;
  const validation = validateFixes(ctx, plan).combined;

  test('the engine side: the final read is not logged, and the recommended plan lowers the stealth', () => {
    expect(detection.steps.map((s) => s.logged)).toEqual([false, null, false]);
    expect(detection.label).toBe('visibility unknown');
    expect(plan.proposals[0]!.generator).toBe('trail-data-events-s3');
    expect(validation.flags).toEqual([]);
    expect(validation.detection.silentStepsBefore).toBe(2);
    expect(validation.detection.silentStepsAfter).toBe(1);
  });

  test('the attack path shows the silent final step with its reason, the stealth and the label from the engine', async ({ page }) => {
    await openAnalyst(page, house);
    await page.getByRole('tab', { name: 'Attack paths' }).click();
    const path = page.getByTestId('attack-path').first();
    await expect(path.getByTestId('path-stealth')).toHaveText(stealthText(detection.stealth));
    await expect(path.getByTestId('path-label')).toHaveText(labelText(detection.label)!);
    await expect(path.getByTestId('path-first-seen')).toHaveText(firstSeenText(detection));
    const last = path.getByTestId('path-step').nth(2);
    await expect(last).toHaveAttribute('data-logged', 'false');
    await expect(last.getByTestId('logged-badge')).toContainText('Not logged');
    await expect(last.getByTestId('logged-badge')).toContainText('no log in the plan records it');
  });

  test('Make steps visible: review the trail diff, check the stealth drop, approve; the maze then shows the step logged', async ({ page }) => {
    await openAnalyst(page, house);
    await page.getByRole('tab', { name: 'Fix' }).click();
    const steps = page.getByTestId('make-visible-step');
    await expect(steps).toHaveCount(2);
    await steps.nth(1).getByTestId('make-visible').click();
    await expect(page.getByTestId('visibility-choices')).toContainText('Recommended');
    const viewer = page.getByTestId('patch-viewer');
    await expect(viewer).toHaveAttribute('data-mode', 'diff');
    const diff = (await viewer.textContent()) ?? '';
    for (const line of plan.proposals[0]!.text.split('\n').filter((l) => /^\+/.test(l) && !/^\+\+\+/.test(l))) expect(diff, line).toContain(line);
    await expect(page.getByTestId('fix-approve')).toBeDisabled();
    await page.getByTestId('fix-check').click();
    const listed = validation.detection.listedPaths[0]!;
    await expect(page.getByTestId('fix-stealth')).toContainText(`${stealthText(listed.stealthBefore)} before, ${stealthText(listed.stealthAfter)} after`);
    await expect(page.getByTestId('fix-preview')).toContainText('no problems found');
    await page.getByTestId('fix-approve').click();
    await expect(page.getByTestId('fix-approved')).toBeVisible();
    await expect(page.getByTestId('ba-silent')).toContainText(`${validation.detection.silentStepsBefore} before, ${validation.detection.silentStepsAfter} after`);
    // the maze is rebuilt from the engine's re-scan: the corridor into the bucket is logged now, the attack paths are the same
    await page.getByTestId('toggle-view').click();
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    await page.waitForFunction(() => window.__hcMaze !== undefined);
    const corridors = await page.evaluate(() => window.__hcMaze!.corridors());
    expect(corridors.find((c) => c.id === MANOR_FINAL)?.logged).toBe(true);
    expect(await page.evaluate(() => window.__hcMaze!.phase())).toBe('after-fix');
    expect(await page.evaluate(() => window.__hcMaze!.noRoute())).toBe(false);
  });
});

test.describe('the Asylum: first seen at step 5 of 5', () => {
  const house: HouseName = 'asylum';
  const detection = scanOracle(house).detection.paths[0]!;

  test('the engine says the secret read is the first logged step', () => {
    expect(detection.firstLoggedStep).toBe(5);
    expect(firstSeenText(detection)).toBe('First seen at step 5 of 5');
  });

  test('the analyst view shows it for the first path', async ({ page }) => {
    await openAnalyst(page, house);
    await page.getByRole('tab', { name: 'Attack paths' }).click();
    const path = page.getByTestId('attack-path').first();
    await expect(path.getByTestId('path-first-seen')).toHaveText('First seen at step 5 of 5');
    await expect(path.getByTestId('path-stealth')).toHaveText(stealthText(detection.stealth));
    await expect(path.getByTestId('path-label')).toHaveText('Partly visible');
  });

  test('the maze shows it for the top route', async ({ page }) => {
    await openMaze(page, house);
    await expect(page.getByTestId('hud-first-seen')).toContainText('First seen at step 5 of 5');
  });
});

test.describe('the maze: unlogged corridors and the translucent marker (Manor)', () => {
  const house: HouseName = 'manor';
  const result = scanOracle(house);
  const path = result.attackPaths[0]!;
  const rooms = path.nodes.filter((n) => n !== 'internet');

  test('the corridor into the bucket reports logged false and the marker is translucent on it; logged and unknown steps leave it opaque', async ({ page }) => {
    await openMaze(page, house);
    const corridors = await page.evaluate(() => window.__hcMaze!.corridors());
    for (const step of path.steps.slice(1)) {
      expect(corridors.find((c) => c.id === `${step.from}>${step.to}`)?.logged, `${step.from} to ${step.to}`).toBe(step.logged);
    }
    expect(corridors.find((c) => c.id === MANOR_FINAL)?.logged).toBe(false);
    expect(await page.evaluate(() => window.__hcMaze!.ghost().alpha)).toBe(1);
    await page.evaluate((id) => window.__hcMaze!.chooseEntry(id), rooms[0]!);
    // internet to the instance: not logged
    await expect.poll(() => page.evaluate(() => window.__hcMaze!.ghost().alpha)).toBe(UNLOGGED_MARKER_ALPHA);
    // runs-as: unknown
    await page.evaluate((id) => window.__hcMaze!.moveTo(id), rooms[1]!);
    await expect.poll(() => page.evaluate(() => window.__hcMaze!.ghost().alpha)).toBe(1);
    // the bucket read: not logged
    await page.evaluate((id) => window.__hcMaze!.moveTo(id), rooms[2]!);
    await expect.poll(() => page.evaluate(() => window.__hcMaze!.ghost().alpha)).toBe(UNLOGGED_MARKER_ALPHA);
    expect(await page.evaluate(() => window.__hcMaze!.score())).toMatchObject({ weight: path.totalWeight, par: path.totalWeight, rating: 'perfect' });
  });
});
