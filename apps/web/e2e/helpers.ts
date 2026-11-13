import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { buildGraph, terraformPlanSource } from '@hauntedcloud/engine';

export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
export type HouseName = (typeof HOUSES)[number];

export const planFile = (house: HouseName): string =>
  fileURLToPath(new URL(`../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url));

export const readPlanText = (house: HouseName): string => readFileSync(planFile(house), 'utf8');

/** The oracle: parse the plan and call buildGraph (strict) directly, independent of the UI's scan() path. */
export function oracle(house: HouseName): { nodes: number; edges: number } {
  const loaded = terraformPlanSource.load({ files: [{ name: house, content: readPlanText(house) }] });
  const { graph } = buildGraph(loaded.resources);
  return { nodes: graph.nodes.length, edges: graph.edges.length };
}

/** Wait until the graph canvas has drawn exactly this many nodes. */
export async function waitForGraph(page: Page, nodes: number): Promise<void> {
  const canvas = page.getByTestId('graph-canvas');
  await canvas.and(page.locator('[data-ready="true"]')).waitFor();
  await page.waitForFunction(
    (n) => document.querySelector('[data-testid=graph-canvas]')?.getAttribute('data-node-count') === String(n),
    nodes,
  );
}

/** A plan with `count` simple resources, for the performance check. Built in memory. */
export function bigPlan(count: number): string {
  const resources = Array.from({ length: count }, (_, i) => ({
    address: `aws_s3_bucket.b${i}`,
    mode: 'managed',
    type: 'aws_s3_bucket',
    name: `b${i}`,
    values: { bucket: `example-bucket-${i}`, tags: i % 5 === 0 ? { data_classification: 'pii' } : {} },
    sensitive_values: {},
  }));
  return JSON.stringify({
    format_version: '1.2',
    planned_values: { root_module: { resources } },
    resource_changes: [],
    configuration: { root_module: { resources: [] } },
  });
}
