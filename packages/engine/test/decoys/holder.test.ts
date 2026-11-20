import { describe, expect, it } from 'vitest';
import type { AttackPath } from '../../src/analysis/types';
import type { SecurityGraph } from '../../src/index';
import { decoyRoutes, holderOf, topPath } from '../../src/decoys/holder';
import { loadHouse } from '../remediation/helpers';

const lab = loadHouse('possessed-lab').scan;
const STEP = { from: 'entry:aws_lb.web', to: 'compute:aws_ecs_service.legacy' };

describe('placement', () => {
  it('takes the best-ranked listed path of the lb to ecs step and the earliest identity at or after it', () => {
    const path = topPath(lab.attackPaths, STEP);
    expect(path?.id).toBe('P2');
    const holder = holderOf(lab.graph, path as AttackPath, STEP);
    expect(holder).toEqual({ ok: true, holder: 'identity:aws_iam_role.task', index: 3 });
  });

  it('gives a route for every listed path that contains the holder, the top path first', () => {
    const top = topPath(lab.attackPaths, STEP) as AttackPath;
    const routes = decoyRoutes(lab.attackPaths, 'identity:aws_iam_role.task', 'secret:x.y', top);
    expect(routes.map((r) => r.path.id)).toEqual(['P2', 'P3']);
    for (const r of routes) {
      expect(r.nodes[0]).toBe('internet');
      expect(r.nodes.slice(-2)).toEqual(['identity:aws_iam_role.task', 'secret:x.y']);
    }
  });

  it('reports no-holder when no identity follows the step, and for a step not on the path', () => {
    const graph = { nodes: [{ id: 'internet', type: 'internet' }, { id: 'entry:a.b', type: 'entry' }, { id: 'data:c.d', type: 'data' }], edges: [] } as unknown as SecurityGraph;
    const path = { id: 'P1', nodes: ['internet', 'entry:a.b', 'data:c.d'] } as AttackPath;
    expect(holderOf(graph, path, { from: 'internet', to: 'entry:a.b' })).toEqual({ ok: false, reason: 'no-holder' });
    expect(holderOf(graph, path, { from: 'entry:a.b', to: 'compute:z.z' })).toEqual({ ok: false, reason: 'no-holder' });
    expect(topPath([path], { from: 'a', to: 'b' })).toBeUndefined();
  });

  it('treats an admin-equivalent identity like any other identity', () => {
    const graph = { nodes: [{ id: 'internet', type: 'internet' }, { id: 'compute:a.b', type: 'compute' }, { id: 'identity:r.admin', type: 'identity', findings: ['iam:admin-equivalent'] }, { id: 'data:c.d', type: 'data' }], edges: [] } as unknown as SecurityGraph;
    const path = { id: 'P1', nodes: ['internet', 'compute:a.b', 'identity:r.admin', 'data:c.d'] } as AttackPath;
    expect(holderOf(graph, path, { from: 'compute:a.b', to: 'identity:r.admin' })).toEqual({ ok: true, holder: 'identity:r.admin', index: 2 });
  });
});
