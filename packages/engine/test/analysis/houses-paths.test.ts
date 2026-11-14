import { describe, expect, it } from 'vitest';
import { engineFields, listHouses, readKeyText, renderKey, scanHouse, type EngineFields } from '../../scripts/house-answers';

/**
 * The answer keys (fixtures/haunted-houses/<house>/expected.json) are the contract for the engine.
 * Compared here: entryPoints, crownJewels and attackPaths. chokePoints and minimalFixSet belong to the
 * blast-radius spec and are NOT compared. Houses are discovered by listing the directory, so a new
 * house is covered with no code change.
 */
const houses = listHouses();

const keyOf = (house: string): EngineFields & { chokePoints: unknown; minimalFixSet: unknown } =>
  JSON.parse(readKeyText(house)) as EngineFields & { chokePoints: unknown; minimalFixSet: unknown };

const pathLine = (p: { id: string; nodes: string[]; edgeKinds: string[]; totalWeight: number }): string =>
  `${p.id} (weight ${p.totalWeight}): ${p.nodes.map((n, i) => (i === 0 ? n : `-${p.edgeKinds[i - 1]}-> ${n}`)).join(' ')}`;

describe('haunted house discovery', () => {
  it('finds the three houses by listing the fixtures directory', () => {
    expect(houses).toEqual(['asylum', 'manor', 'possessed-lab']);
  });
});

describe.each(houses)('%s: the engine reproduces expected.json', (house) => {
  const result = scanHouse(house);
  const actual = engineFields(result);
  const expected = keyOf(house);

  it('entryPoints (node and edgeKind, in order)', () => {
    expect(actual.entryPoints, `${house}: entry points`).toEqual(expected.entryPoints);
  });

  it('crownJewels (node ids, sorted)', () => {
    expect(actual.crownJewels, `${house}: crown jewels`).toEqual(expected.crownJewels);
  });

  it('attackPaths: same count, and per path the id, nodes, edgeKinds and totalWeight, in order', () => {
    expect(actual.attackPaths.map(pathLine), `${house}: the list of attack paths`).toEqual(expected.attackPaths.map(pathLine));
    expect(actual.attackPaths).toHaveLength(expected.attackPaths.length);
    expected.attackPaths.forEach((want, i) => {
      const got = actual.attackPaths[i];
      expect(got?.id, `${house}: position ${i}`).toBe(want.id);
      expect(got?.nodes, `${house} ${want.id}: nodes`).toEqual(want.nodes);
      expect(got?.edgeKinds, `${house} ${want.id}: edgeKinds`).toEqual(want.edgeKinds);
      expect(got?.totalWeight, `${house} ${want.id}: totalWeight`).toBe(want.totalWeight);
    });
  });

  it('no path is conditional and rankWeight equals totalWeight, so the key order is the engine order', () => {
    for (const p of result.attackPaths) {
      expect(p.confidence, `${house} ${p.id}`).toBe('certain');
      expect(p.rankWeight, `${house} ${p.id}`).toBe(p.totalWeight);
      expect(p.steps.every((s) => s.confidence === 'certain'), `${house} ${p.id}: steps`).toBe(true);
    }
    for (const e of result.entryPoints) expect(e.confidence, `${house}: entry ${e.node}`).toBe('certain');
  });

  it('every step has a MITRE technique, evidence with a file and a statement, and at least one listed edge', () => {
    for (const p of result.attackPaths) {
      expect(p.steps, `${house} ${p.id}`).toHaveLength(p.nodes.length - 1);
      p.steps.forEach((s, i) => {
        const where = `${house} ${p.id} step ${i + 1} (${s.from} -${s.kind}-> ${s.to})`;
        expect(s.from, where).toBe(p.nodes[i]);
        expect(s.to, where).toBe(p.nodes[i + 1]);
        expect(s.technique, where).toMatch(/^(T\d{4}(\.\d{3})?|OWASP LLM\d{2})$/);
        expect(s.evidence.file, where).not.toBe('');
        expect(s.evidence.statement, where).not.toBe('');
        expect(s.edges.length, where).toBeGreaterThan(0);
        expect(s.edges[0]?.kind, where).toBe(s.kind);
      });
    }
  });

  it('the path ids are P1..Pn without gaps, every path starts at internet and ends at a listed crown jewel', () => {
    expect(result.attackPaths.map((p) => p.id)).toEqual(result.attackPaths.map((_, i) => `P${i + 1}`));
    const jewels = new Set(actual.crownJewels);
    for (const p of result.attackPaths) {
      expect(p.nodes[0], p.id).toBe('internet');
      expect(jewels.has(p.nodes[p.nodes.length - 1] as string), p.id).toBe(true);
      expect(new Set(p.nodes).size, `${p.id}: no repeated node`).toBe(p.nodes.length);
    }
  });

  it('every risk factor is in 0..1 and every score is an integer 0..100', () => {
    for (const p of result.attackPaths) {
      for (const f of [p.risk.exposure, p.risk.exploitability, p.risk.impact]) {
        expect(f, `${house} ${p.id}`).toBeGreaterThanOrEqual(0);
        expect(f, `${house} ${p.id}`).toBeLessThanOrEqual(1);
      }
      expect(Number.isInteger(p.risk.score), `${house} ${p.id}`).toBe(true);
      expect(p.risk.score, `${house} ${p.id}`).toBeGreaterThan(0);
      expect(p.risk.score, `${house} ${p.id}`).toBeLessThanOrEqual(100);
    }
  });

  it('the scan is deterministic: a second scan gives an equal result', () => {
    expect(scanHouse(house)).toEqual(result);
  });

  it('the rendered answer key is byte-identical to the committed file (so the snapshots script changes nothing)', () => {
    expect(renderKey(readKeyText(house), actual)).toBe(readKeyText(house));
  });
});

describe('renderKey (the snapshots script)', () => {
  const house = 'asylum';
  const text = readKeyText(house);
  const fields = engineFields(scanHouse(house));

  it('rewrites only the five engine-owned fields: house, difficulty, requiredAccess, notes and key order stay', () => {
    const tampered: EngineFields = { entryPoints: [], crownJewels: ['data:x.y'], attackPaths: [], chokePoints: [], minimalFixSet: [] };
    const out = JSON.parse(renderKey(text, tampered)) as Record<string, unknown>;
    const original = JSON.parse(text) as Record<string, unknown>;
    expect(out.entryPoints).toEqual([]);
    expect(out.crownJewels).toEqual(['data:x.y']);
    expect(out.attackPaths).toEqual([]);
    expect(out.chokePoints).toEqual([]);
    expect(out.minimalFixSet).toEqual([]);
    for (const untouched of ['house', 'difficulty', 'notes']) expect(out[untouched], untouched).toEqual(original[untouched]);
    expect(Object.keys(out)).toEqual(Object.keys(original));
  });
  it('keeps requiredAccess exactly where it is', () => {
    const lab = readKeyText('possessed-lab');
    const out = JSON.parse(renderKey(lab, engineFields(scanHouse('possessed-lab')))) as Record<string, unknown>;
    expect(out.requiredAccess).toEqual((JSON.parse(lab) as Record<string, unknown>).requiredAccess);
    expect(Object.keys(out)).toEqual(Object.keys(JSON.parse(lab) as object));
  });
  it('repairs a key whose paths, jewels and entry points were tampered back to the committed text', () => {
    const tampered = renderKey(text, { ...fields, entryPoints: [], crownJewels: [], attackPaths: [] });
    expect(tampered).not.toBe(text);
    expect(renderKey(tampered, fields)).toBe(text);
  });
  it('keeps the written fix text of an edge that is already listed, and uses the engine text for a new edge', () => {
    const original = JSON.parse(text) as { chokePoints: Array<{ from: string; to: string; kind: string; fix: string }> };
    const listed = original.chokePoints[0]!;
    const withEdited = text.replace(JSON.stringify(listed.fix), JSON.stringify('EDITED BY A PERSON'));
    expect(withEdited).not.toBe(text);
    const out = JSON.parse(renderKey(withEdited, fields)) as typeof original;
    expect(out.chokePoints.find((e) => e.from === listed.from && e.to === listed.to && e.kind === listed.kind)?.fix).toBe('EDITED BY A PERSON');
    // a key that has dropped the edge gets the engine's generic fix text back
    const dropped = JSON.parse(text) as Record<string, unknown>;
    dropped.chokePoints = [];
    const regenerated = JSON.parse(renderKey(`${JSON.stringify(dropped, null, 2)}\n`, fields)) as typeof original;
    const engineText = fields.chokePoints.find((e) => e.from === listed.from && e.to === listed.to && e.kind === listed.kind)?.fix;
    expect(regenerated.chokePoints.find((e) => e.from === listed.from && e.to === listed.to && e.kind === listed.kind)?.fix).toBe(engineText);
    expect(engineText).toBeTruthy();
  });
  it('keeps CRLF line endings and the trailing newline', () => {
    const crlf = text.replace(/\n/g, '\r\n');
    const out = renderKey(crlf, fields);
    expect(out).toBe(crlf);
    expect(out.endsWith('\r\n')).toBe(true);
  });
});
