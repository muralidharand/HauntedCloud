import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { buildGraph, buildRemediationContext, scan, terraformPlanSource, type AnalyzedScanResult, type RemediationContext, type RequiredAccess } from '@hauntedcloud/engine';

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

/**
 * The oracle for the blast radius and choke point checks: the engine's own scan of the house, with the
 * `requiredAccess` of its answer key (the same input the app gives the engine), called here in Node.
 */
export function scanOracle(house: HouseName): AnalyzedScanResult {
  const loaded = terraformPlanSource.load({ files: [{ name: house, content: readPlanText(house) }] });
  const keyFile = fileURLToPath(new URL(`../../../fixtures/haunted-houses/${house}/expected.json`, import.meta.url));
  const key = JSON.parse(readFileSync(keyFile, 'utf8')) as { requiredAccess?: RequiredAccess[] };
  return scan({ resources: loaded.resources, requiredAccess: key.requiredAccess ?? [] });
}

/**
 * The oracle for the fix checks: the engine's own context for a house (scan with its required access, the edge
 * sources and its main.tf), built here in Node. The page must show what the engine returns for the same inputs.
 */
export function remediationOracle(house: HouseName): RemediationContext {
  const loaded = terraformPlanSource.load({ files: [{ name: house, content: readPlanText(house) }] });
  if (loaded.remediation === undefined) throw new Error(`no remediation data for ${house}`);
  const keyFile = fileURLToPath(new URL(`../../../fixtures/haunted-houses/${house}/expected.json`, import.meta.url));
  const key = JSON.parse(readFileSync(keyFile, 'utf8')) as { requiredAccess?: RequiredAccess[] };
  const result = scan({ resources: loaded.resources, requiredAccess: key.requiredAccess ?? [] });
  const tfFile = fileURLToPath(new URL(`../../../fixtures/haunted-houses/${house}/main.tf`, import.meta.url));
  return buildRemediationContext({ ...loaded.remediation, scan: result, sourceFiles: [{ name: `${house}/main.tf`, text: readFileSync(tfFile, 'utf8') }] });
}
/** A CSS colour as Cytoscape reports it (`#rrggbb` or `rgb(r,g,b)`), as upper-case `#RRGGBB`. */
export function toHex(css: string): string {
  const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(css);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  return css.toUpperCase();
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

/** The first screen is the house picker: choose a house, then switch the lights on to reach the plain analyst view. */
export async function gotoAnalyst(page: Page, house: HouseName = 'manor'): Promise<void> {
  await page.goto('/');
  await page.getByTestId('house-' + house).click();
  await page.getByTestId('toggle-view').click();
  await page.getByTestId('graph-canvas').waitFor();
}
