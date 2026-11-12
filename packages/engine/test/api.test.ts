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
