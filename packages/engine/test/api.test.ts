import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as api from '../src/index';

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('public API', () => {
  it('exports the documented surface from index.ts', () => {
    const names = [
      'NodeSchema', 'EdgeSchema', 'EvidenceSchema', 'SecurityGraphSchema', 'ScanInputSchema', 'ScanResultSchema',
      'NormalizedResourceSchema', 'NODE_TYPES', 'EDGE_KINDS', 'GRAPH_VERSION',
      'DEFAULT_EDGE_WEIGHTS', 'defaultWeight', 'runsAsWeight', 'DEFAULT_TECHNIQUES',
      'INTERNET_ID', 'nodeId', 'GraphBuilder', 'buildGraph',
      'serializeGraph', 'deserializeGraph', 'toGraphology', 'fromGraphology',
      'mergeSources', 'inMemorySource', 'exampleResources', 'buildExampleGraph',
      'GraphBuildError', 'GraphParseError', 'scan',
      'parsePolicyDocument', 'serializePolicy', 'allows',
      'networkEdge', 'runsAsEdge', 'assumeEdge', 'passRoleEdge', 'escalateEdge',
      'readEdge', 'writeEdge', 'invokeEdge', 'credentialEdge', 'promptEdge',
      'analyzeAttackPaths', 'describeEntryPoints', 'describeCrownJewels', 'isVulnerabilityFinding', 'scorePath',
      'CONDITIONAL_PENALTY', 'CONDITIONAL_FACTOR', 'VULN_RAISE', 'ADMIN_PORT_RAISE', 'ALL_PORTS_RAISE', 'MAX_STEP_WEIGHT',
      'DEFAULT_K_PATHS_PER_JEWEL', 'AnalyzedScanResultSchema', 'AttackPathSchema', 'EntryPointSchema', 'CrownJewelSchema',
      'bfsFrom', 'blastRadius', 'leakSimulation', 'isLeakSubject', 'chokePoints', 'minimalFixSet', 'annotateFixSet',
      'estimateFixCost', 'stepFixCost', 'makeFixCostContext', 'FIX_RULES',
      'BlastRadiusSchema', 'LeakSimulationSchema', 'ChokePointsSchema', 'ChokeStepSchema', 'ChokeNodeSchema', 'MinimalFixSetSchema',
      // remediation loop
      'buildRemediationContext', 'proposeFixes', 'applyOps', 'validateFixes', 'approveFixes', 'validationIsCurrent', 'renderPatch',
      'FIX_GENERATORS', 'GUIDANCE_RULES', 'locateResourceBlock', 'renderUnifiedDiff', 'PARAMETER_KINDS', 'FixPlanSchema', 'ValidationSchema', 'ProposalSchema',
    ];
    for (const n of names) expect(api, n).toHaveProperty(n);
  });
});

describe('engine source constraints', () => {
  const files = sourceFiles(srcDir);

  it('finds source files', () => {
    expect(files.length).toBeGreaterThan(10);
  });
  it('uses no Node-only modules and never imports from apps/*', () => {
    const bad = /from\s+['"](node:[^'"]*|fs|fs\/[^'"]*|path|os|child_process|crypto|[^'"]*\/apps\/[^'"]*|@hauntedcloud\/(web|cli|action))['"]/;
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(bad);
  });
  it('uses plain security terms, no Halloween names', () => {
    const themed = /hauntedDoor|ghostTrail|goldenPumpkin|redFog|cursedKey|bottleneckBridge|\bghost\b|pumpkin/i;
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(themed);
  });
  it('does not use localeCompare (locale-dependent ordering)', () => {
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.localeCompare\(/);
  });
  it('defines edge weights only in weights.ts', () => {
    const offenders = files.filter(
      (f) => !f.endsWith('weights.ts') && /network:\s*1,\s*credential:\s*1/.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

describe('analysis and scoring constraints', () => {
  const own = sourceFiles(srcDir).filter((f) => /[\\/](analysis|scoring)[\\/]/.test(f));
  it('finds the analysis and scoring files', () => {
    expect(own.length).toBeGreaterThanOrEqual(8);
  });
  it('analysis and scoring use no Node-only modules, no console, no eval', () => {
    for (const f of own) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/from\s+['"](node:[^'"]*|fs|path|os|child_process|crypto)['"]/);
      expect(code, f).not.toMatch(/console\.|\beval\s*\(|new\s+Function\s*\(/);
    }
  });
  it('defines the scoring constants only in scoring/constants.ts', () => {
    const definition = /\bexport\s+const\s+(CONDITIONAL_PENALTY|CONDITIONAL_FACTOR|VULN_RAISE|ADMIN_PORT_RAISE|ALL_PORTS_RAISE|MAX_STEP_WEIGHT)\b/;
    const offenders = sourceFiles(srcDir).filter((f) => !/scoring[\\/]constants\.ts$/.test(f) && definition.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('writes no literal crown jewel threshold in the analysis or scoring code', () => {
    for (const f of own) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/(>=|<=|>|<|max\()\s*0\.7\b|\b0\.7\s*[,)]/);
    }
  });
  it('the analysis never imports the parsers (it works on the graph only)', () => {
    for (const f of own.filter((x) => /[\\/]analysis[\\/]/.test(x))) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/from\s+['"]\.\.\/parsers\//);
    }
  });
});

describe('scan() fix fields', () => {
  it('returns chokePoints and minimalFixSet that match their schemas, and no blast radius', () => {
    const result = api.scan({ resources: api.exampleResources });
    expect(api.ChokePointsSchema.safeParse(result.chokePoints).success).toBe(true);
    expect(api.MinimalFixSetSchema.safeParse(result.minimalFixSet).success).toBe(true);
    expect(result).not.toHaveProperty('blastRadius');
    expect(result.chokePoints.totalPaths).toBe(result.attackPaths.length);
  });

  it('an older serialized result without the new fields still parses, with empty defaults', () => {
    const result = api.scan({ resources: api.exampleResources });
    const old: Record<string, unknown> = { ...result };
    delete old.chokePoints;
    delete old.minimalFixSet;
    const parsed = api.AnalyzedScanResultSchema.parse(old);
    expect(parsed.chokePoints).toEqual({ edges: [], nodes: [], totalPaths: 0 });
    expect(parsed.minimalFixSet).toEqual({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false });
  });
});