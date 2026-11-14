/**
 * Risk score of an attack path: exposure x exploitability x impact, each 0..1, shown 0..100.
 * Formulas and constants: .kiro/steering/risk-scoring.md (constants in ./constants.ts).
 *
 *   exposure       = entry node exposure (clamped); 0 means "never set", and its internet edge proves exposure -> 1
 *   ease           = clamp01(1 - (meanEffectiveWeight - 1) / (MAX_STEP_WEIGHT - 1)),  mean = rankWeight / hops
 *   raise          = 1 - (vuln ? 1-VULN_RAISE : 1) x (adminPort ? 1-ADMIN_PORT_RAISE : 1) x (allPorts ? 1-ALL_PORTS_RAISE : 1)
 *   exploitability = (ease + (1 - ease) x raise) x (path conditional ? CONDITIONAL_FACTOR : 1)
 *   impact         = max(jewel sensitivity, CROWN_JEWEL_THRESHOLD)
 *   score          = round(100 x r4(exposure) x r4(exploitability) x r4(impact)),  r4 = round to 4 decimals
 *
 * Each raise applies once per finding TYPE, however many findings the path has. Findings only raise
 * exploitability: they never change edges, weights, path existence or order.
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { NET_ALL_PORTS_OPEN, NET_ADMIN_PORT_PREFIX } from '../parsers/aws/facts';
import type { Node } from '../graph/model';
import { CROWN_JEWEL_THRESHOLD } from '../graph/sensitivity';
import type { Risk } from '../analysis/types';
import { ADMIN_PORT_RAISE, ALL_PORTS_RAISE, CONDITIONAL_FACTOR, MAX_STEP_WEIGHT, VULN_RAISE } from './constants';

const VULN_PATTERN = /\bCVE-\d{4}-\d{4,}\b/i;

/** A finding that records a known vulnerability: an advisory id, or the `vuln:` prefix. */
export function isVulnerabilityFinding(finding: string): boolean {
  return VULN_PATTERN.test(finding) || /^vuln:/i.test(finding);
}

export const isAdminPortFinding = (finding: string): boolean => finding.startsWith(NET_ADMIN_PORT_PREFIX);
export const isAllPortsFinding = (finding: string): boolean => finding === NET_ALL_PORTS_OPEN;

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/** What the score needs to know about a path. */
export interface ScorableDraft {
  /** `internet`, the entry point, ..., the jewel. */
  nodes: readonly string[];
  /** Sum of effective weights. */
  rankWeight: number;
  confidence: 'certain' | 'conditional';
}

export function scorePath(draft: ScorableDraft, nodes: ReadonlyMap<string, Node>): Risk {
  const hops = draft.nodes.length - 1;
  const entry = nodes.get(draft.nodes[1] as string);
  const jewel = nodes.get(draft.nodes[draft.nodes.length - 1] as string);

  const entryExposure = clamp01(entry?.exposure ?? 0);
  const exposure = entryExposure === 0 ? 1 : entryExposure;

  const meanWeight = hops > 0 ? draft.rankWeight / hops : 1;
  const ease = clamp01(1 - (meanWeight - 1) / (MAX_STEP_WEIGHT - 1));

  const vuln = draft.nodes.some((id) => (nodes.get(id)?.findings ?? []).some(isVulnerabilityFinding));
  const entryFindings = entry?.findings ?? [];
  const adminPort = entryFindings.some(isAdminPortFinding);
  const allPorts = entryFindings.some(isAllPortsFinding);
  const raise = 1 - (vuln ? 1 - VULN_RAISE : 1) * (adminPort ? 1 - ADMIN_PORT_RAISE : 1) * (allPorts ? 1 - ALL_PORTS_RAISE : 1);
  const raised = ease + (1 - ease) * raise;
  const exploitability = clamp01(raised * (draft.confidence === 'conditional' ? CONDITIONAL_FACTOR : 1));

  const impact = clamp01(Math.max(jewel?.sensitivity ?? 0, CROWN_JEWEL_THRESHOLD));

  const factors = { exposure: r4(exposure), exploitability: r4(exploitability), impact: r4(impact) };
  const score = Math.round(Number((100 * factors.exposure * factors.exploitability * factors.impact).toFixed(6)));
  return { ...factors, score: Math.min(100, Math.max(0, score)) };
}
