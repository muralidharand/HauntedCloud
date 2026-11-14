import { expect, test, type Page } from '@playwright/test';
import { blastRadius, isLeakSubject, leakSimulation } from '@hauntedcloud/engine';
import { colors, BLAST_OPACITY } from '../src/analyst/tokens';
import { oracle, scanOracle, toHex, waitForGraph, type HouseName } from './helpers';

// Blast radius on node click, and choke point edges in their own colour. The expected numbers are
// computed in this test process by calling the engine directly (scanOracle, blastRadius, leakSimulation);
// the page must show exactly those numbers. The page only maps the engine result to styles and text.

async function openHouse(page: Page, house: HouseName): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Sample cloud').selectOption(house);
  await waitForGraph(page, oracle(house).nodes);
}

const blastTab = (page: Page) => page.getByRole('tab', { name: 'Blast radius' });

async function clickElement(page: Page, id: string): Promise<void> {
  const position = await page.evaluate((elementId) => window.__hcTest!.renderedPosition(elementId), id);
  expect(position, `${id} is drawn`).not.toBeNull();
  await page.mouse.click(position!.x, position!.y);
}

const highlighted = (page: Page): Promise<number> =>
  page.evaluate(() => window.__hcTest!.classCount('blast-1') + window.__hcTest!.classCount('blast-2') + window.__hcTest!.classCount('blast-3'));

test.describe('blast radius on click (Asylum)', () => {
  const house: HouseName = 'asylum';
  const result = scanOracle(house);
  const START = 'identity:aws_iam_role.fn';
  const expected = isLeakSubject(result.graph, START)
    ? leakSimulation(result.graph, START, result.attackPaths, { pins: result.crownJewelPins })
    : blastRadius(result.graph, START, { pins: result.crownJewelPins });

  test('the panel shows the engine numbers and the graph highlights exactly the reached nodes by hop', async ({ page }) => {
    await openHouse(page, house);
    await blastTab(page).click();
    await expect(page.getByTestId('blast-hint')).toBeVisible();
    expect(await highlighted(page)).toBe(0);

    await clickElement(page, START);
    await expect(page.getByTestId('panel-blast-radius')).toHaveAttribute('data-start', START);

    // (a) the panel equals the engine
    await expect(page.getByTestId('blast-reached-count')).toHaveText(String(expected.nodes.length));
    await expect(page.getByTestId('blast-jewel-count')).toHaveText(String(expected.crownJewels.length));
    await expect(page.getByTestId('blast-sensitivity')).toHaveText(String(expected.totalSensitivity));
    expect(expected.nodes.length).toBeGreaterThan(0);
    expect(expected.crownJewels.length).toBeGreaterThan(0);

    // (b) the highlight equals the reached set, ring by ring
    expect(await highlighted(page)).toBe(expected.nodes.length);
    for (const ring of [1, 2, 3] as const) {
      const want = expected.nodes.filter((n) => Math.min(n.hops, 3) === ring).length;
      expect(await page.evaluate((r) => window.__hcTest!.classCount(`blast-${r}`), ring), `blast-${ring}`).toBe(want);
    }
    // the hop is also text: in the node label and in the panel groups
    for (const reached of expected.nodes) {
      const label = await page.evaluate((id) => window.__hcTest!.nodeLabel(id), reached.node);
      expect(label, reached.node).toMatch(new RegExp(`\\(hop ${reached.hops}\\)$`));
    }
    for (const hop of new Set(expected.nodes.map((n) => n.hops))) await expect(page.getByTestId(`blast-hop-${hop}`)).toBeVisible();
    // the start node itself is not highlighted
    expect(await page.evaluate((id) => window.__hcTest!.nodeLabel(id), START)).not.toMatch(/\(hop \d+\)$/);
  });

  test('an identity is shown as a leak: internet reachability and attack path ids come from the engine', async ({ page }) => {
    await openHouse(page, house);
    await blastTab(page).click();
    const ADMIN = 'identity:aws_iam_role.admin';
    const leak = leakSimulation(result.graph, ADMIN, result.attackPaths, { pins: result.crownJewelPins });
    await clickElement(page, ADMIN);
    await expect(page.getByRole('heading', { level: 3, name: 'If this credential leaks' })).toBeVisible();
    await expect(page.getByTestId('blast-internet')).toHaveText(leak.reachableFromInternet ? `yes, ${leak.internetHops} hops` : 'no');
    await expect(page.getByTestId('blast-paths')).toHaveText(leak.onAttackPaths.join(', '));
  });

  test('clicking another node moves the highlight, and clearing the selection removes it (d)', async ({ page }) => {
    await openHouse(page, house);
    await blastTab(page).click();
    await clickElement(page, START);
    expect(await highlighted(page)).toBe(expected.nodes.length);

    const OTHER = 'compute:aws_lambda_function.api';
    const other = blastRadius(result.graph, OTHER, { pins: result.crownJewelPins });
    await clickElement(page, OTHER);
    await expect(page.getByTestId('panel-blast-radius')).toHaveAttribute('data-start', OTHER);
    await expect(page.getByTestId('blast-reached-count')).toHaveText(String(other.nodes.length));
    expect(await highlighted(page)).toBe(other.nodes.length);

    const box = (await page.getByTestId('graph-canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width - 20, box.y + 20);
    await expect(page.getByTestId('blast-hint')).toBeVisible();
    expect(await highlighted(page)).toBe(0);
  });

  test('the Details tab shows no highlight', async ({ page }) => {
    await openHouse(page, house);
    await clickElement(page, START);
    await expect(page.getByTestId('details-name')).toBeVisible();
    expect(await highlighted(page)).toBe(0);
  });
});

for (const house of ['asylum', 'possessed-lab'] as const) {
  test.describe(`choke point edges (${house})`, () => {
    const result = scanOracle(house);
    const chokeIds = new Set(result.chokePoints.edges.flatMap((s) => s.edgeIds));
    const fixSetIds = new Set(result.minimalFixSet.steps.flatMap((s) => s.edgeIds));

    test('the edges the engine lists are drawn thick and in the choke point colour, and no others', async ({ page }) => {
      await openHouse(page, house);
      const ids = await page.evaluate(() => window.__hcTest!.edgeIds('choke'));
      expect(new Set(ids)).toEqual(chokeIds);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        const style = await page.evaluate((edgeId) => window.__hcTest!.edgeStyle(edgeId), id);
        expect(style, id).not.toBeNull();
        expect(style!.width, id).toBe(4);
        expect(toHex(style!.lineColor), id).toBe(colors['choke-point'].toUpperCase());
      }
      const other = result.graph.edges.map((e) => `${e.from}|${e.kind}|${e.to}`).find((id) => !chokeIds.has(id));
      if (other !== undefined) {
        const style = await page.evaluate((edgeId) => window.__hcTest!.edgeStyle(edgeId), other);
        expect(style!.width).not.toBe(4);
        expect(toHex(style!.lineColor)).not.toBe(colors['choke-point'].toUpperCase());
      }
    });

    test('the fix set edges the engine lists are the ones flagged in the graph data', async ({ page }) => {
      await openHouse(page, house);
      const ids = await page.evaluate(() => window.__hcTest!.edgeIds('fixSet'));
      expect(new Set(ids)).toEqual(fixSetIds);
      expect(fixSetIds.size).toBeGreaterThan(0);
    });

    test('selecting a choke point edge says "closes X of Y paths" with the engine numbers, and notes the fix set', async ({ page }) => {
      await openHouse(page, house);
      const step = result.chokePoints.edges[0]!;
      await clickElement(page, step.edgeIds[0]!);
      await expect(page.getByTestId('edge-details')).toBeVisible();
      await expect(page.getByTestId('choke-label')).toHaveText(step.label);
      await expect(page.getByTestId('choke-label')).toHaveText(/^closes \d+ of \d+ paths$/);
      await expect(page.getByTestId('choke-cost')).toHaveText(String(step.fixCost));
      await expect(page.getByTestId('choke-rule')).toHaveText(step.rule);
      const inFixSet = step.edgeIds.some((id) => fixSetIds.has(id));
      if (inFixSet) await expect(page.getByTestId('fix-set-note')).toHaveText('In the minimal fix set');
      else await expect(page.getByTestId('fix-set-note')).toHaveCount(0);
    });
  });
}

test('the Possessed Lab fix set in the page is the one in the answer key (required access is honoured)', async ({ page }) => {
  const result = scanOracle('possessed-lab');
  expect(result.minimalFixSet.cost).toBe(5);
  expect(result.minimalFixSet.steps).toHaveLength(3);
  expect(result.minimalFixSet.removesRequiredAccess).toBe(false);
  await openHouse(page, 'possessed-lab');
  const ids = await page.evaluate(() => window.__hcTest!.edgeIds('fixSet'));
  expect(new Set(ids)).toEqual(new Set(result.minimalFixSet.steps.flatMap((s) => s.edgeIds)));
  // the cheaper reads of the ECS task role are required access, so they are not part of the fix set
  expect(ids.some((id) => id.includes('aws_iam_role.task|read|'))).toBe(false);
});

test('the hop opacities used by the page are the tokens', () => {
  expect(BLAST_OPACITY).toEqual({ 1: 0.75, 2: 0.5, 3: 0.3 });
});
