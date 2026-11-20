// Fixture consistency test for `decoySuggestions` (lantern-traps task 2.3). No engine code: only the relations
// that .kiro/steering/haunted-houses.md ("Decoy suggestions per house") lists, checked on the key itself.
import { describe, expect, it } from 'vitest';
import { HOUSES, at, readHouse, type DecoySuggestionKey } from './helpers.js';

const firstTrue = (values: ReadonlyArray<boolean | null>): number | null => {
  const i = values.indexOf(true);
  return i < 0 ? null : i + 1;
};
const smallerNonNull = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));

describe.each(HOUSES)('decoy suggestions: %s', (name) => {
  const key = readHouse(name).expected;
  const suggestions: DecoySuggestionKey[] = key.decoySuggestions ?? [];

  if (name !== 'possessed-lab') {
    it('lists no suggestion (no residual step)', () => {
      expect(key.decoySuggestions).toBeUndefined();
    });
    return;
  }

  it('lists exactly one suggestion, for the residual lb to ECS step', () => {
    expect(suggestions.map((s) => s.step)).toEqual(['entry:aws_lb.web|compute:aws_ecs_service.legacy']);
    expect(at(suggestions, 0).kind).toBe('decoy-secret');
    expect(at(suggestions, 0).status).toBe('ready');
    expect(at(suggestions, 0).name).toBe('lab/prod/db-admin-backup');
    expect(at(suggestions, 0).decoyNode).toBe('secret:aws_secretsmanager_secret.decoy_secret_task');
    expect(at(suggestions, 0).holder).toBe('identity:aws_iam_role.task');
  });

  describe.each(suggestions.map((s) => [s.step, s] as const))('%s', (_step, s) => {
    const [from, to] = s.step.split('|') as [string, string];
    const holderPaths = key.attackPaths.filter((p) => p.nodes.includes(s.holder));

    it('names every listed path that contains the holder, and only those', () => {
      expect(s.paths.map((p) => p.id)).toEqual(holderPaths.map((p) => p.id));
    });

    it('the decoy node id is secret:<type>.decoy_secret_<holder label> and no real node has it', () => {
      const holderLabel = s.holder.split('.').at(-1);
      expect(s.decoyNode).toBe(`secret:aws_secretsmanager_secret.decoy_secret_${holderLabel}`);
      for (const p of key.attackPaths) expect(p.nodes).not.toContain(s.decoyNode);
      expect(key.crownJewels).not.toContain(s.decoyNode);
    });

    it.each(s.paths.map((p) => [p.id, p] as const))('%s: route shape and derived values', (id, p) => {
      const path = key.attackPaths.find((x) => x.id === id);
      expect(path, `path ${id} exists`).toBeDefined();
      const holderIndex = p.decoyRoute.length - 2;
      expect(p.decoyRoute[0]).toBe('internet');
      expect(p.decoyRoute.at(-1)).toBe(s.decoyNode);
      expect(p.decoyRoute[holderIndex]).toBe(s.holder);
      // The route is the path up to and including the holder, then the decoy.
      expect(p.decoyRoute.slice(0, -1)).toEqual(path!.nodes.slice(0, holderIndex + 1));
      // The residual step is on the route and the holder is the earliest identity at or after its `from` node.
      const fromIndex = p.decoyRoute.indexOf(from);
      expect(fromIndex).toBeGreaterThanOrEqual(0);
      expect(p.decoyRoute[fromIndex + 1]).toBe(to);
      const earliest = p.decoyRoute.findIndex((n, i) => i >= fromIndex && n.startsWith('identity:'));
      expect(earliest).toBe(holderIndex);

      expect(p.loggedRoute).toHaveLength(p.decoyRoute.length - 1);
      expect(p.loggedRoute.at(-1)).toBe(true);
      // The steps before the decoy step are the path's own steps.
      expect(p.loggedRoute.slice(0, -1)).toEqual(path!.logged.slice(0, holderIndex));

      expect(p.before).toEqual({ firstLoggedStep: firstTrue(path!.logged), firstAlertedStep: null });
      expect(p.after.firstLoggedStep).toBe(smallerNonNull(p.before.firstLoggedStep, firstTrue(p.loggedRoute)));
      expect(p.after.firstAlertedStep).toBe(p.decoyRoute.length - 1);
    });
  });
});
