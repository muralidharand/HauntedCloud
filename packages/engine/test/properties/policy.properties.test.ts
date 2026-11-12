import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allows, parsePolicyDocument, serializePolicy, type PolicyStatement } from '../../src/index';
import { NUM_RUNS, arbAction, arbRawPolicy, arbResource } from './iam-generators';

const run = { numRuns: NUM_RUNS };
const SOURCE = { file: 'policy.json', line: 0 };

const errorsOf = (r: { errors: Array<{ severity?: string }> }) => r.errors.filter((e) => (e.severity ?? 'error') === 'error');

/** Concrete-ish probe texts taken from the statements' own patterns. */
function patternProbes(statements: readonly PolicyStatement[]): Array<[string, string]> {
  const probes: Array<[string, string]> = [];
  for (const s of statements) {
    for (const a of s.actions) {
      probes.push([a, s.resources[0] ?? '*']);
      probes.push([a.replace(/[*?]/g, 'x'), (s.resources[0] ?? '*').replace(/[*?]/g, 'x')]);
    }
  }
  return probes;
}

describe('policy parse -> serialize -> parse', () => {
  it('preserves the statements and the effective permissions', () => {
    fc.assert(
      fc.property(arbRawPolicy, fc.array(fc.tuple(arbAction, arbResource), { maxLength: 6 }), (doc, randomProbes) => {
        const first = parsePolicyDocument(doc, SOURCE);
        expect(errorsOf(first)).toEqual([]);

        const second = parsePolicyDocument(serializePolicy(first.statements), SOURCE);
        expect(errorsOf(second)).toEqual([]);
        expect(second.statements).toEqual(first.statements);

        for (const [action, resource] of [...randomProbes, ...patternProbes(first.statements)]) {
          expect(allows(second.statements, action, resource)).toBe(allows(first.statements, action, resource));
        }
      }),
      run,
    );
  });

  it('serializes to a valid document: version, arrays, and keys that parse back identically after JSON', () => {
    fc.assert(
      fc.property(arbRawPolicy, (doc) => {
        const first = parsePolicyDocument(doc, SOURCE);
        const serialized = serializePolicy(first.statements);
        expect(serialized.Version).toBe('2012-10-17');
        const viaJson = parsePolicyDocument(JSON.stringify(serialized), SOURCE);
        expect(viaJson.statements).toEqual(first.statements);
      }),
      run,
    );
  });

  it('reads the same statements from an object, a JSON string and a URL-encoded JSON string', () => {
    fc.assert(
      fc.property(arbRawPolicy, (doc) => {
        const fromObject = parsePolicyDocument(doc, SOURCE).statements;
        const text = JSON.stringify(doc);
        expect(parsePolicyDocument(text, SOURCE).statements).toEqual(fromObject);
        expect(parsePolicyDocument(encodeURIComponent(text), SOURCE).statements).toEqual(fromObject);
      }),
      run,
    );
  });

  it('keeps patterns exactly as written (nothing is expanded) apart from sorting and de-duplication', () => {
    fc.assert(
      fc.property(arbRawPolicy, (doc) => {
        const { statements } = parsePolicyDocument(doc, SOURCE);
        const raw = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
        expect(statements).toHaveLength(raw.length);
        statements.forEach((s, i) => {
          const r = raw[i] as Record<string, unknown>;
          const written = ([] as string[]).concat((r.Action ?? r.NotAction) as string | string[]);
          expect(s.actions).toEqual([...new Set(written)].sort());
        });
      }),
      run,
    );
  });
});

describe('policy parsing never throws', () => {
  const isResult = (r: { statements: unknown; errors: unknown }): boolean => Array.isArray(r.statements) && Array.isArray(r.errors);

  it('for arbitrary values, strings and JSON', () => {
    fc.assert(
      fc.property(fc.oneof(fc.anything(), fc.string(), fc.jsonValue(), fc.string({ unit: 'binary' })), (value) => {
        return isResult(parsePolicyDocument(value, SOURCE));
      }),
      { numRuns: 300 },
    );
  });

  it('for truncated, corrupted and key-deleted versions of valid documents', () => {
    const arbMutated = fc
      .tuple(arbRawPolicy, fc.nat(400), fc.nat(400), fc.constantFrom('truncate', 'corrupt', 'delete-key'))
      .map(([doc, a, b, kind]) => {
        const text = JSON.stringify(doc);
        if (kind === 'truncate') return text.slice(0, a % (text.length + 1));
        if (kind === 'corrupt') {
          const i = a % text.length;
          return text.slice(0, i) + String.fromCharCode(33 + (b % 90)) + text.slice(i + 1);
        }
        const copy = JSON.parse(text) as Record<string, unknown>;
        const stmts = (Array.isArray(copy.Statement) ? copy.Statement : [copy.Statement]) as Array<Record<string, unknown>>;
        const target = stmts[a % stmts.length] as Record<string, unknown>;
        const keys = Object.keys(target);
        delete target[keys[b % keys.length] as string];
        return JSON.stringify(copy);
      });
    fc.assert(fc.property(arbMutated, (text) => isResult(parsePolicyDocument(text, SOURCE))), run);
  });

  it('drops only the malformed statement and reports it, so a Deny is never lost silently', () => {
    fc.assert(
      fc.property(arbRawPolicy, fc.constantFrom('Effect', 'Action'), (doc, breakKey) => {
        const good = parsePolicyDocument(doc, SOURCE).statements.length;
        const broken = {
          Effect: breakKey === 'Effect' ? 'Maybe' : 'Deny',
          ...(breakKey === 'Action' ? {} : { Action: '*' }),
          Resource: '*',
        };
        const list = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
        const result = parsePolicyDocument({ Version: '2012-10-17', Statement: [...list, broken] }, SOURCE);
        expect(result.statements).toHaveLength(good);
        expect(errorsOf(result).length).toBeGreaterThanOrEqual(1);
      }),
      run,
    );
  });
});
