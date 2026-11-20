import { expect, test, type Page } from '@playwright/test';
import { proposeFixes, renderPatch, stepKey, validateFixes, type ParameterValues } from '@hauntedcloud/engine';
import { gotoAnalyst, oracle, remediationOracle, waitForGraph, type HouseName } from './helpers';

// The remediation loop end to end. The expected diff, numbers and residual steps are computed in this test
// process by calling the engine directly (remediationOracle, proposeFixes, validateFixes, renderPatch); the page must
// show exactly those. The page only displays what the engine returns.

async function openHouse(page: Page, house: HouseName): Promise<void> {
  await gotoAnalyst(page, house);
  await waitForGraph(page, oracle(house).nodes);
}

async function clickElement(page: Page, id: string): Promise<void> {
  const position = await page.evaluate((elementId) => window.__hcTest!.renderedPosition(elementId), id);
  expect(position, `${id} is drawn`).not.toBeNull();
  await page.mouse.click(position!.x, position!.y);
}

/** The lines of a diff that change something (`+` and `-`, not the file headers). */
const changedLines = (diff: string): string[] => diff.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l));

const approve = (page: Page) => page.getByTestId('fix-approve');

test.describe('fix the Asylum choke point (the primary demo fix)', () => {
  const house: HouseName = 'asylum';
  const ctx = remediationOracle(house);
  const step = ctx.scan.chokePoints.edges[0]!;
  const key = stepKey(step);
  const plan = proposeFixes(ctx, { kind: 'choke', key });
  const proposal = plan.proposals[0]!;
  const validation = validateFixes(ctx, plan).combined;

  test('the engine side of the demo: the top choke point is the PassRole step and its fix is a diff', () => {
    expect(key).toBe('identity:aws_iam_role.fn>identity:aws_iam_role.admin>pass-role');
    expect(proposal.mode).toBe('diff');
    expect(proposal.status).toBe('ready');
    expect(validation.flags).toEqual([]);
    expect(validation.reachability.jewelsBefore.length).toBe(2);
    expect(validation.reachability.jewelsAfter.length).toBe(0);
    expect(validation.listedPaths.before.length).toBe(2);
    expect(validation.listedPaths.after.length).toBe(0);
  });

  test('review the diff, check, approve, and see the paths go to zero', async ({ page }) => {
    await openHouse(page, house);
    await clickElement(page, step.edgeIds[0]!);
    await page.getByTestId('fix-this').click();
    await expect(page.getByRole('tab', { name: 'Fix' })).toHaveAttribute('aria-selected', 'true');

    // the diff: main.tf, with the engine's own + and - lines
    const viewer = page.getByTestId('patch-viewer');
    await expect(viewer).toHaveAttribute('data-mode', 'diff');
    const shown = (await viewer.textContent()) ?? '';
    expect(shown).toContain('--- a/asylum/main.tf');
    for (const line of changedLines(proposal.text)) expect(shown, line).toContain(line);
    expect(changedLines(proposal.text).length).toBeGreaterThan(0);

    // the suggested value is prefilled and marked; nothing typed
    const suggestion = proposal.parameters[0]!.value as string[];
    await expect(page.getByTestId('parameter-roleArns').getByRole('textbox')).toHaveValue(suggestion.join(', '));
    await expect(page.getByTestId('parameter-suggested')).toContainText('confirm this value');

    // Approve needs a check of this exact patch
    await expect(approve(page)).toBeDisabled();
    await page.getByTestId('fix-check').click();
    await expect(page.getByTestId('fix-preview')).toContainText('no problems found');
    await expect(approve(page)).toBeEnabled();

    // editing the value makes the check out of date
    const input = page.getByTestId('parameter-roleArns').getByRole('textbox');
    await input.fill('arn:aws:iam::123456789012:role/asylum-other-role');
    await expect(page.getByTestId('fix-stale')).toContainText('out of date, check again');
    await expect(approve(page)).toBeDisabled();
    await page.getByTestId('fix-check').click();
    await expect(approve(page)).toBeEnabled();
    // back to the suggestion: a different patch again, so the check must be repeated
    await input.fill(suggestion.join(', '));
    await expect(page.getByTestId('fix-stale')).toBeVisible();
    await expect(approve(page)).toBeDisabled();
    await page.getByTestId('fix-check').click();
    await expect(approve(page)).toBeEnabled();

    await approve(page).click();
    const card = page.getByTestId('before-after');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('ba-jewels')).toHaveText(`${validation.reachability.jewelsBefore.length} before, ${validation.reachability.jewelsAfter.length} after`);
    await expect(card.getByTestId('ba-jewels')).toHaveText('2 before, 0 after');
    await expect(card.getByTestId('ba-paths')).toHaveText('2 before, 0 after');
    await expect(card.getByTestId('ba-path-removed')).toHaveCount(validation.listedPaths.removed.length);
    for (const row of await card.getByTestId('ba-path-removed').all()) await expect(row).toContainText('removed');
    await expect(card.getByTestId('ba-sensitivity')).toHaveText(`${validation.exposedSensitivity.before} before, ${validation.exposedSensitivity.after} after`);
    await expect(card.getByTestId('ba-mincut')).toHaveText(`${validation.minCut.before} before, ${validation.minCut.after} after`);
    await expect(card.getByTestId('ba-required')).toHaveText('intact');

    // the removed edges are drawn dashed and faded: as many as the engine says
    expect(validation.edges.removed.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__hcTest!.removedEdgeCount())).toBe(validation.edges.removed.length);

    // the patch download is the engine's patch, byte for byte
    const approval = { approved: true as const, overridden: false, overriddenFlags: [] };
    const expectedPatch = renderPatch(ctx, plan, approval).diff!.text;
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('fix-download-diff').click()]);
    expect(download.suggestedFilename()).toBe('remediation-asylum.diff');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString('utf8')).toBe(expectedPatch);

    // the removed edge says so in its details; reset clears the marks
    await clickElement(page, validation.edges.removed[0]!);
    await page.getByRole('tab', { name: 'Details' }).click();
    await expect(page.getByTestId('edge-removed')).toBeVisible();
    await page.getByRole('tab', { name: 'Fix' }).click();
    await page.getByTestId('fix-reset').click();
    expect(await page.evaluate(() => window.__hcTest!.removedEdgeCount())).toBe(0);
  });
});

test.describe('fix all on the Possessed Lab', () => {
  const house: HouseName = 'possessed-lab';
  const ctx = remediationOracle(house);
  const first = proposeFixes(ctx, { kind: 'fixSet' });
  const oidc = first.proposals.find((p) => p.generator === 'oidc-pin-sub')!;
  const values: ParameterValues = { [oidc.id]: { repo: 'example-org/example-repo', branch: 'main' } };
  const plan = proposeFixes(ctx, { kind: 'fixSet' }, values);
  const validation = validateFixes(ctx, plan).combined;

  test('two routes close; the load balancer to ECS step stays, with its mitigations', async ({ page }) => {
    expect(plan.residual.map((r) => r.key)).toEqual(['entry:aws_lb.web>compute:aws_ecs_service.legacy>network']);
    await openHouse(page, house);
    await page.getByRole('tab', { name: 'Fix' }).click();
    await page.getByTestId('fix-all').click();

    await expect(page.getByTestId('proposal')).toHaveCount(plan.proposals.length);
    await expect(page.getByTestId('fix-check')).toBeDisabled(); // the CI role's repository and branch are still needed
    await page.getByTestId('parameter-repo').getByRole('textbox').fill('example-org/example-repo');
    await page.getByTestId('parameter-branch').getByRole('textbox').fill('main');
    await page.getByTestId('fix-check').click();
    await expect(approve(page)).toBeEnabled();
    await approve(page).click();

    const card = page.getByTestId('before-after');
    await expect(card.getByTestId('ba-jewels')).toHaveText(`${validation.reachability.jewelsBefore.length} before, ${validation.reachability.jewelsAfter.length} after`);
    expect(validation.reachability.jewelsAfter.length).toBeGreaterThan(0); // the page must not claim zero
    await expect(card.getByTestId('ba-required')).toHaveText('intact');
    expect(await page.evaluate(() => window.__hcTest!.removedEdgeCount())).toBe(validation.edges.removed.length);

    // the remaining step, with its mitigations as text
    const residual = page.getByTestId('residual-step');
    await expect(residual).toHaveCount(1);
    await expect(residual.getByTestId('residual-key')).toHaveText('entry:aws_lb.web>compute:aws_ecs_service.legacy>network');
    await expect(residual.getByTestId('mitigation-hardening').first()).toBeVisible();
    // monitoring comes from the detection result: this step is not logged, so the engine offers a flow log (not a placeholder)
    await expect(residual.getByTestId('mitigation-monitoring')).toContainText('VPC flow logs');
    await expect(residual.getByTestId('mitigation-monitoring')).not.toContainText('planned');
    // lantern-traps replaced the "planned" placeholder: the decoy mitigation is the engine's suggestion for the step
    await expect(residual.getByTestId('mitigation-decoy')).toContainText('Place a decoy on this route');
    await expect(residual.getByTestId('mitigation-decoy')).not.toContainText('planned');
    await expect(page.getByTestId('fix-approved')).toContainText('not a full fix');
  });
});

test.describe('a fix that takes away access the workload needs', () => {
  // The Manor's web role must keep reading its own assets bucket (required access). Naming the bucket without its objects (/*) takes that away.
  const house: HouseName = 'manor';
  const ctx = remediationOracle(house);
  const key = 'identity:aws_iam_role.web>data:aws_s3_bucket.customers>read';
  const BOTH = ['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*'];
  const BUCKET_ONLY = [BOTH[0]!];

  test('is flagged, cannot be approved by default, and "Approve anyway" is a separate control that needs a current check', async ({ page }) => {
    const id = proposeFixes(ctx, { kind: 'choke', key }).proposals[0]!.id;
    const flagged = proposeFixes(ctx, { kind: 'choke', key }, { [id]: { resources: BUCKET_ONLY } });
    expect(validateFixes(ctx, flagged).combined.flags).toEqual(['breaks-required-access']);

    await openHouse(page, house);
    await clickElement(page, 'identity:aws_iam_role.web|read|data:aws_s3_bucket.customers');
    await page.getByTestId('fix-this').click();
    const input = page.getByTestId('parameter-resources').getByRole('textbox');
    await input.fill(BUCKET_ONLY.join(', '));
    await page.getByTestId('fix-check').click();

    await expect(page.getByTestId('fix-flag-breaks-required-access')).toContainText('app_assets');
    await expect(approve(page)).toBeDisabled();
    const anyway = page.getByTestId('fix-approve-anyway');
    await expect(anyway).toBeVisible();
    await expect(anyway).not.toBeFocused();

    // changing the value makes the check stale: the override goes away until the fix is checked again
    await input.fill(BOTH.join(', '));
    await expect(page.getByTestId('fix-stale')).toBeVisible();
    await expect(page.getByTestId('fix-approve-anyway')).toHaveCount(0);
    await input.fill(BUCKET_ONLY.join(', '));
    await page.getByTestId('fix-check').click();
    await page.getByTestId('fix-approve-anyway').click();
    await expect(page.getByTestId('fix-approved')).toContainText('override');
    await expect(page.getByTestId('before-after').getByTestId('ba-required')).toContainText('broken');
  });
});
