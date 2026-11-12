import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allows, type PolicyStatement } from '../../src/index';
import { globMatch } from '../../src/parsers/iam/match';
import {
  ALLOW_ALL,
  FILLER_NEVER,
  NUM_RUNS,
  arbAction,
  arbAnyText,
  arbListAndPermutation,
  arbMatchingStatement,
  arbResource,
  arbStatement,
  arbStatementFor,
  arbWord,
  rank,
} from './iam-generators';

const run = { numRuns: NUM_RUNS };

describe('allows: required properties', () => {
  it('Action "*" on Resource "*" allows every generated action and resource (no Deny present)', () => {
    const arbOnlyAllows = fc.array(arbStatement.map((s): PolicyStatement => ({ ...s, effect: 'Allow' })), { maxLength: 4 });
    fc.assert(
      fc.property(arbAnyText, arbAnyText, arbOnlyAllows, fc.nat(4), (action, resource, others, at) => {
        const statements = [...others];
        statements.splice(Math.min(at, statements.length), 0, ALLOW_ALL);
        return allows(statements, action, resource) === 'allow';
      }),
      run,
    );
  });

  it('allows every action of a service that is in no action list', () => {
    fc.assert(
      fc.property(arbWord(1, 8), arbWord(1, 12), (service, name) => allows([ALLOW_ALL], `unlisted-${service}:${name}`, '*') === 'allow'),
      run,
    );
  });

  it('an explicit unconditional Deny that matches always beats any other statements, in any position', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) =>
        fc.tuple(
          fc.constant(action),
          fc.constant(resource),
          arbMatchingStatement(action, resource, { effect: 'Deny' }),
          fc.array(fc.oneof(arbStatementFor(action, resource), fc.constant(ALLOW_ALL)), { maxLength: 5 }),
          fc.nat(5),
        ),
      );
    fc.assert(
      fc.property(arbCase, ([action, resource, deny, others, at]) => {
        const statements = [...others];
        statements.splice(Math.min(at, statements.length), 0, deny);
        return allows(statements, action, resource) === 'deny';
      }),
      run,
    );
  });

  it('a matching Deny written as NotAction/NotResource also wins', () => {
    fc.assert(
      fc.property(arbAction, arbResource, (action, resource) => {
        const deny: PolicyStatement = {
          ...ALLOW_ALL,
          effect: 'Deny',
          actions: ['zz-never:*'],
          notAction: true,
          resources: ['zz-never:*'],
          notResource: true,
        };
        return allows([ALLOW_ALL, deny], action, resource) === 'deny';
      }),
      run,
    );
  });

  it('adding an Allow statement never lowers the result (deny < unknown < allow); allow never becomes deny', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) =>
        fc.tuple(
          fc.constant(action),
          fc.constant(resource),
          fc.array(arbStatementFor(action, resource), { maxLength: 6 }),
          arbStatementFor(action, resource).map((s): PolicyStatement => ({ ...s, effect: 'Allow' })),
        ),
      );
    fc.assert(
      fc.property(arbCase, ([action, resource, statements, extraAllow]) => {
        const before = allows(statements, action, resource);
        const after = allows([...statements, extraAllow], action, resource);
        expect(rank(after)).toBeGreaterThanOrEqual(rank(before));
        if (before === 'allow') expect(after).not.toBe('deny');
      }),
      run,
    );
  });
});

describe('allows: further properties', () => {
  it('a statement set whose only matching Allow is conditional gives unknown, never allow', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) =>
        fc.tuple(fc.constant(action), fc.constant(resource), arbMatchingStatement(action, resource, { effect: 'Allow', conditional: true })),
      );
    fc.assert(
      fc.property(arbCase, ([action, resource, conditional]) => {
        expect(allows([conditional, FILLER_NEVER], action, resource)).toBe('unknown');
      }),
      run,
    );
  });

  it('a statement set whose only matching Allow uses a policy variable gives unknown, never allow', () => {
    fc.assert(
      fc.property(arbAction, arbWord(1, 8), (action, bucket) => {
        const withVariable: PolicyStatement = { ...ALLOW_ALL, resources: ['arn:aws:s3:::${aws:username}/*'] };
        expect(allows([withVariable, FILLER_NEVER], action, `arn:aws:s3:::${bucket}/key`)).toBe('unknown');
        // The variable cannot make a non-matching resource match.
        expect(allows([withVariable, FILLER_NEVER], action, `arn:aws:iam::123456789012:role/${bucket}`)).toBe('deny');
      }),
      run,
    );
  });
  it('an unconditional Allow plus a conditional Deny that both match gives unknown (the Deny may apply)', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) =>
        fc.tuple(
          fc.constant(action),
          fc.constant(resource),
          arbMatchingStatement(action, resource, { effect: 'Allow' }),
          arbMatchingStatement(action, resource, { effect: 'Deny', conditional: true }),
        ),
      );
    fc.assert(
      fc.property(arbCase, ([action, resource, allow, conditionalDeny]) => {
        expect(allows([allow, conditionalDeny], action, resource)).toBe('unknown');
        expect(allows([conditionalDeny, allow], action, resource)).toBe('unknown');
        // The conditional Deny alone, with no Allow, is an implicit deny.
        expect(allows([conditionalDeny], action, resource)).toBe('deny');
      }),
      run,
    );
  });

  it('matches resources case-sensitively (ARNs are case-sensitive) and actions case-insensitively', () => {
    const swapCase = (s: string): string => [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
    fc.assert(
      fc.property(arbAction, arbResource, (action, resource) => {
        fc.pre(swapCase(resource) !== resource);
        const allowThisResource: PolicyStatement = { ...ALLOW_ALL, resources: [resource] };
        expect(allows([allowThisResource], action, resource)).toBe('allow');
        expect(allows([allowThisResource], action, swapCase(resource))).toBe('deny');
        const allowThisAction: PolicyStatement = { ...ALLOW_ALL, actions: [action] };
        expect(allows([allowThisAction], swapCase(action), resource)).toBe('allow');
      }),
      run,
    );
  });

  it('is independent of statement order', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) =>
        fc.tuple(fc.constant(action), fc.constant(resource), arbListAndPermutation(arbStatementFor(action, resource))),
      );
    fc.assert(
      fc.property(arbCase, ([action, resource, [list, permuted]]) => {
        return allows(list, action, resource) === allows(permuted, action, resource);
      }),
      run,
    );
  });

  it('matches actions case-insensitively', () => {
    const arbCase = fc
      .tuple(arbAction, arbResource)
      .chain(([action, resource]) => fc.tuple(fc.constant(action), fc.constant(resource), fc.array(arbStatementFor(action, resource), { maxLength: 5 })));
    fc.assert(
      fc.property(arbCase, ([action, resource, statements]) => {
        const upper = allows(statements, action.toUpperCase(), resource);
        const lower = allows(statements, action.toLowerCase(), resource);
        return upper === lower;
      }),
      run,
    );
  });

  it('never throws and always returns one of allow/deny/unknown, even for junk input', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (statements, action, resource) => {
        const result = allows(statements as never, action as never, resource as never);
        return result === 'allow' || result === 'deny' || result === 'unknown';
      }),
      run,
    );
  });
});

describe('globMatch: agrees with a reference regular expression', () => {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reference = (pattern: string, text: string, fold: boolean): boolean => {
    const body = [...pattern].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : escape(c))).join('');
    return new RegExp(`^${body}$`, fold ? 'isu' : 'su').test(text);
  };
  const alphabet = fc.constantFrom('a', 'b', 'A', '.', ':', 'é');

  it('on generated patterns and texts', () => {
    const arbPattern = fc.array(fc.oneof(alphabet, fc.constant('*'), fc.constant('?')), { maxLength: 8 }).map((a) => a.join(''));
    const arbText = fc.array(alphabet, { maxLength: 10 }).map((a) => a.join(''));
    fc.assert(
      fc.property(arbPattern, arbText, fc.boolean(), (pattern, text, fold) => {
        return globMatch(pattern, text, fold) === reference(pattern, text, fold);
      }),
      { numRuns: 500 },
    );
  });

  it('finishes quickly on a pathological pattern', () => {
    const started = Date.now();
    expect(globMatch('*a*a*a*a*a*a*a*a*b', 'a'.repeat(20_000), false)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
