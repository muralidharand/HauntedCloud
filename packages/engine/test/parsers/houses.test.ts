import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CROWN_JEWEL_THRESHOLD,
  DEFAULT_EDGE_WEIGHTS,
  buildGraph,
  serializeGraph,
  terraformPlanSource,
  type Edge,
  type EdgeKind,
  type SecurityGraph,
} from '../../src/index';

/**
 * The proof for the core path: parse each committed haunted-house plan with the PUBLIC parser,
 * build the graph in strict mode, and compare it with the house's answer key (expected.json).
 * No analysis code is involved: paths are enumerated here by a plain depth-first search.
 */

const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
type House = (typeof HOUSES)[number];

const houseFile = (house: House, file: string): string => fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/${file}`, import.meta.url));

interface AnswerKey {
  entryPoints: Array<{ node: string; edgeKind: string }>;
  crownJewels: string[];
  attackPaths: Array<{ id: string; nodes: string[]; edgeKinds: string[]; totalWeight: number }>;
}
const answerKey = (house: House): AnswerKey => JSON.parse(readFileSync(houseFile(house, 'expected.json'), 'utf8')) as AnswerKey;

function parseHouse(house: House) {
  const result = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(houseFile(house, 'plan.json'), 'utf8') }] });
  return { result, graph: buildGraph(result.resources).graph };
}

/** Weight of an edge in the answer keys: the default for its kind (fixtures use no overrides), IMDSv1 runs-as = 1. */
const expectedWeight = (house: House, kind: EdgeKind): number => (house === 'manor' && kind === 'runs-as' ? 1 : DEFAULT_EDGE_WEIGHTS[kind]);

interface FoundPath {
  nodes: string[];
  kinds: string[];
  weight: number;
}

/** Every simple path from the internet to a crown jewel (a path may pass through another jewel). */
function enumeratePaths(graph: SecurityGraph): FoundPath[] {
  const jewels = new Set(
    graph.nodes.filter((n) => (n.type === 'data' || n.type === 'secret') && n.sensitivity >= CROWN_JEWEL_THRESHOLD).map((n) => n.id),
  );
  // Parallel edges between one node pair are ONE step (risk-scoring.md): the primary edge is the lowest weight, ties by kind.
  const primary = new Map<string, Edge>();
  for (const e of graph.edges) {
    const key = `${e.from}|${e.to}`;
    const current = primary.get(key);
    if (current === undefined || e.weight < current.weight || (e.weight === current.weight && e.kind < current.kind)) primary.set(key, e);
  }
  const outgoing = new Map<string, Edge[]>();
  for (const e of primary.values()) outgoing.set(e.from, [...(outgoing.get(e.from) ?? []), e]);

  const found: FoundPath[] = [];
  const visit = (node: string, nodes: string[], kinds: string[], weight: number): void => {
    if (nodes.length > 1 && jewels.has(node)) found.push({ nodes: [...nodes], kinds: [...kinds], weight });
    for (const e of outgoing.get(node) ?? []) {
      if (nodes.includes(e.to)) continue; // simple paths only
      visit(e.to, [...nodes, e.to], [...kinds, e.kind], weight + e.weight);
    }
  };
  visit('internet', ['internet'], [], 0);
  return found;
}

const pathKey = (nodes: readonly string[], kinds: readonly string[]): string => `${nodes.join('>')} | ${kinds.join(',')}`;

describe.each(HOUSES)('%s', (house) => {
  const { result, graph } = parseHouse(house);
  const key = answerKey(house);

  it('parses with no errors or warnings and builds in strict mode', () => {
    expect(result.errors).toEqual([]);
    expect(result.skipped.unsupported).toEqual({});
  });

  it('every hop of every answer-key path exists with the listed kind, the default weight and certain confidence', () => {
    for (const path of key.attackPaths) {
      let total = 0;
      path.nodes.slice(0, -1).forEach((from, i) => {
        const to = path.nodes[i + 1] as string;
        const kind = path.edgeKinds[i] as EdgeKind;
        const found = graph.edges.find((e) => e.from === from && e.to === to && e.kind === kind);
        expect(found, `${path.id}: ${from} -${kind}-> ${to}`).toBeDefined();
        expect(found!.confidence, `${path.id}: ${from} -${kind}-> ${to}`).toBe('certain');
        expect(found!.weight, `${path.id}: ${from} -${kind}-> ${to}`).toBe(expectedWeight(house, kind));
        total += found!.weight;
      });
      expect(total, path.id).toBe(path.totalWeight);
    }
  });

  it('the entry points are exactly the nodes with an incoming internet edge, with the listed kinds', () => {
    const fromInternet = graph.edges
      .filter((e) => e.from === 'internet')
      .map((e) => ({ node: e.to, edgeKind: e.kind }))
      .sort((a, b) => (a.node < b.node ? -1 : a.node > b.node ? 1 : 0));
    expect(fromInternet).toEqual(key.entryPoints);
  });

  it('the crown jewels are exactly the data and secret nodes the sensitivity rule marks', () => {
    const jewels = graph.nodes
      .filter((n) => (n.type === 'data' || n.type === 'secret') && n.sensitivity >= CROWN_JEWEL_THRESHOLD)
      .map((n) => n.id)
      .sort();
    expect(jewels).toEqual(key.crownJewels);
  });

  it('the graph has EXACTLY the answer key paths: no missing path and no extra one', () => {
    const actual = enumeratePaths(graph)
      .map((p) => ({ key: pathKey(p.nodes, p.kinds), weight: p.weight }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const expected = key.attackPaths
      .map((p) => ({ key: pathKey(p.nodes, p.edgeKinds), weight: p.totalWeight }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    expect(actual).toEqual(expected);
  });
});

describe('answer-key details that depend on the linker', () => {
  it('asylum: the admin role has no direct read edge to the database; the secret has the credential edge', () => {
    const { graph } = parseHouse('asylum');
    expect(graph.edges.some((e) => e.from === 'identity:aws_iam_role.admin' && e.to === 'data:aws_db_instance.customers')).toBe(false);
    expect(graph.edges.some((e) => e.from === 'secret:aws_secretsmanager_secret.db_password' && e.to === 'data:aws_db_instance.customers' && e.kind === 'credential')).toBe(true);
  });

  it('possessed-lab: the AI path is internet -> API (invoke) -> agent (prompt); the agent itself is not an entry point', () => {
    const { graph } = parseHouse('possessed-lab');
    expect(graph.edges.some((e) => e.from === 'internet' && e.to === 'entry:aws_api_gateway_rest_api.chat' && e.kind === 'invoke')).toBe(true);
    expect(graph.edges.some((e) => e.from === 'entry:aws_api_gateway_rest_api.chat' && e.to === 'ai:aws_bedrockagent_agent.support' && e.kind === 'prompt')).toBe(true);
    expect(graph.edges.some((e) => e.from === 'internet' && e.to === 'ai:aws_bedrockagent_agent.support')).toBe(false);
  });

  it('possessed-lab: the vulnerable image is a tag on the ECS service node, not a weight', () => {
    const { graph } = parseHouse('possessed-lab');
    const service = graph.nodes.find((n) => n.id === 'compute:aws_ecs_service.legacy')!;
    expect(service.tags).toEqual({ scanner_finding: 'EXAMPLE-CVE-0000-0001' });
    const toService = graph.edges.filter((e) => e.to === service.id);
    expect(toService.map((e) => e.weight)).toEqual([DEFAULT_EDGE_WEIGHTS.network]);
  });

  it('possessed-lab: the CI role is exposed by the wildcard sub, with that condition as evidence', () => {
    const { graph } = parseHouse('possessed-lab');
    const e = graph.edges.find((x) => x.from === 'internet' && x.to === 'identity:aws_iam_role.ci_deploy')!;
    expect(e.kind).toBe('assume');
    expect(e.evidence.statement).toContain('token.actions.githubusercontent.com:sub=repo:*');
  });
});

describe('snapshots of the built graphs', () => {
  const SECRET_VALUES = ['EXAMPLE-NOT-A-REAL-PASSWORD', 'EXAMPLE-PARTNER-KEY-NOT-REAL', 'AKIAEXAMPLEHAUNTED01'];

  it.each(HOUSES)('%s: the canonical graph JSON matches the committed snapshot', (house) => {
    expect(serializeGraph(parseHouse(house).graph)).toMatchSnapshot();
  });

  it.each(HOUSES)('%s: no secret value or credential appears anywhere in the output', (house) => {
    const { result, graph } = parseHouse(house);
    const text = JSON.stringify(result) + serializeGraph(graph);
    for (const secret of SECRET_VALUES) expect(text, secret).not.toContain(secret);
    expect(text).not.toMatch(/AKIA[0-9A-Z]{16}/);
    expect(text).not.toMatch(/secret_key|access_key/);
  });
});
