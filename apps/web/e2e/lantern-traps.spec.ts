import { expect, test } from '@playwright/test';
import { proposeDecoys, proposeFixes, rescanFixed, validateFixes } from '@hauntedcloud/engine';
import { gotoAnalyst, oracle, remediationOracle, waitForGraph } from './helpers';

// The decoy (jack-o'-lantern) loop end to end on the Possessed Lab: review the decoy for the residual lb to ecs route, check and approve it,
// then watch the ghost light it in the maze. Every expected value is computed in this test process by the engine
// (remediationOracle, proposeFixes, proposeDecoys, rescanFixed); nothing is typed in from the answer key. The page only shows what the engine returns.

const house = 'possessed-lab';
const ctx = remediationOracle(house);
const fixAll = proposeFixes(ctx, { kind: 'fixSet' });
const residualKey = fixAll.residual[0]!.key;
const [from, to] = residualKey.split('>') as [string, string];
const key = `${from}|${to}`;
const suggestion = proposeDecoys(ctx, key)[0]!;
const patched = rescanFixed(ctx, suggestion.plan);
const holder = suggestion.holder!;
const nodeName = (id: string): string => ctx.scan.graph.nodes.find((n) => n.id === id)!.name;
const pathSteps = (pathKey: string): number => ctx.scan.attackPaths.find((p) => p.nodes.join('>') === pathKey)!.steps.length;
/** The path "Watch the ghost" replays once a decoy exists: the top path, or the first listed path through the holder. */
const replayPath = ctx.scan.attackPaths[0]!.nodes.includes(holder) ? ctx.scan.attackPaths[0]! : ctx.scan.attackPaths.find((p) => p.nodes.includes(holder))!;

test.describe('the engine side of the lab decoy', () => {
  test('the suggestion is ready, on the task role, and both metrics gain', () => {
    expect(residualKey.startsWith('entry:aws_lb.web>compute:aws_ecs_service.legacy')).toBe(true);
    expect(suggestion.status).toBe('ready');
    expect(holder).toBe('identity:aws_iam_role.task');
    expect(suggestion.detectedAtStep).not.toBeNull();
    expect(suggestion.paths.length).toBeGreaterThan(0);
    expect(patched.ok).toBe(true);
  });
});

test.describe('approve the lab decoy and watch the ghost light it', () => {
  test('review, check, approve, then the lantern lights when the ghost reaches the holder room (no network)', async ({ page }) => {
    const outside: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol)) outside.push(request.url());
    });

    await gotoAnalyst(page, house);
    await waitForGraph(page, oracle(house).nodes);

    // The attack paths and the fix set before: the decoy must leave both as they are.
    await page.getByRole('tab', { name: 'Attack paths' }).click();
    const pathsBefore = await page.getByTestId('attack-path').evaluateAll((els) => els.map((e) => e.textContent));
    expect(pathsBefore.length).toBe(ctx.scan.attackPaths.length);

    // Open the residual step from the Decoys group of the Fix tab.
    await page.getByRole('tab', { name: 'Fix' }).click();
    await expect(page.getByTestId('decoys-group')).toBeVisible();
    await expect(page.getByTestId('decoy-step')).toHaveCount(fixAll.residual.length);
    await expect(page.getByTestId('decoys-group')).toContainText(nodeName(from));
    await page.getByTestId('decoy-open').first().click();

    // Holder, name, both metrics before and after for every path through the holder, the wired alarm.
    const panel = page.getByTestId('decoy-panel');
    await expect(panel).toHaveAttribute('data-status', 'ready');
    await expect(page.getByTestId('decoy-holder')).toContainText(nodeName(holder));
    await expect(page.getByTestId('decoy-name')).toContainText(suggestion.name!);
    const rows = page.getByTestId('decoy-path');
    await expect(rows).toHaveCount(suggestion.paths.length);
    const seen = (step: number | null, total: number): string => (step === null ? 'Not seen in the logs we can confirm' : `First seen at step ${step} of ${total}`);
    const alarm = (step: number | null, total: number): string => (step === null ? 'No alarm' : `Alarm at step ${step} of ${total}`);
    for (const [i, p] of suggestion.paths.entries()) {
      const row = rows.nth(i);
      const total = pathSteps(p.key);
      await expect(row.getByTestId('decoy-seen-before')).toContainText(seen(p.before.firstLoggedStep, total));
      await expect(row.getByTestId('decoy-seen-after')).toContainText(seen(p.after.firstLoggedStep, total));
      await expect(row.getByTestId('decoy-alarm-before')).toContainText(alarm(p.before.firstAlertedStep, total));
      await expect(row.getByTestId('decoy-alarm-after')).toContainText(alarm(p.after.firstAlertedStep, total));
    }
    await expect(page.getByTestId('decoy-wired')).toContainText('Alarm wired');
    await expect(page.getByTestId('patch-viewer')).toContainText('aws_secretsmanager_secret');

    // Check and Approve through the existing flow.
    await expect(page.getByTestId('fix-approve')).toBeDisabled();
    await page.getByTestId('fix-check').click();
    await expect(page.getByTestId('fix-preview')).toContainText('no problems found');
    await expect(page.getByTestId('decoy-check')).toContainText('Real edges changed: 0');
    await page.getByTestId('fix-approve').click();
    await expect(page.getByTestId('decoys-approved')).toBeVisible();
    await expect(page.getByTestId('decoy-approved-row')).toContainText(`recorded at step ${suggestion.detectedAtStep}`);

    // Attack paths and fix set are unchanged: on the page and in the engine's re-scan.
    await page.getByRole('tab', { name: 'Attack paths' }).click();
    expect(await page.getByTestId('attack-path').evaluateAll((els) => els.map((e) => e.textContent))).toEqual(pathsBefore);
    if (!patched.ok) throw new Error(patched.reason);
    expect(patched.result.attackPaths.map((p) => p.nodes.join('>'))).toEqual(ctx.scan.attackPaths.map((p) => p.nodes.join('>')));
    expect(patched.result.minimalFixSet).toEqual(ctx.scan.minimalFixSet);
    expect(validateFixes(ctx, suggestion.plan).combined.decoy?.realEdgesChanged).toBe(0);

    // The maze: the decoy is a prop in the holder room, waiting.
    await page.getByTestId('toggle-view').click();
    await page.waitForFunction(() => window.__hcMaze !== undefined);
    await page.waitForSelector('[data-testid=maze-view][data-ready=true]');
    expect(await page.evaluate(() => window.__hcMaze!.phase())).toBe('before');
    const waiting = await page.evaluate(() => window.__hcMaze!.lanterns());
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ room: holder, state: 'waiting', detectedAtStep: suggestion.detectedAtStep });
    await expect(page.getByTestId('hud-decoy')).toContainText('Waiting');

    // Watch the ghost: the lantern is lit when the replay reaches the holder room, and the HUD says the engine's step numbers.
    await page.getByTestId('ghost').click();
    // The tests run with reduced motion (no automatic replay), so the replay is stepped with the Next step button.
    const holderStep = replayPath.nodes.indexOf(holder);
    for (let i = 0; i < holderStep; i++) await page.getByTestId('ghost-next').click();
    await page.waitForFunction(() => window.__hcMaze!.lanterns()[0]?.state === 'lit');
    expect(await page.evaluate(() => window.__hcMaze!.replayIndex())).toBe(holderStep);
    const lit = await page.evaluate(() => window.__hcMaze!.lanterns());
    expect(lit[0]).toMatchObject({ room: holder, state: 'lit', detectedAtStep: suggestion.detectedAtStep, firstAlertedStep: suggestion.paths[0]!.after.firstAlertedStep });
    await expect(page.getByTestId('hud-decoy')).toContainText(`Attacker detected at step ${suggestion.detectedAtStep}`);
    await expect(page.getByTestId('hud-decoy')).toContainText(`Alarm at step ${suggestion.paths[0]!.after.firstAlertedStep}`);

    expect(outside, 'no request leaves localhost').toEqual([]);
  });
});
