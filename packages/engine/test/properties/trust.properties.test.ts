import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PolicyStatement } from '../../src/index';
import { publicAssume, trustAdmits, type TrustPrincipal } from '../../src/parsers/iam/trust';
import { NUM_RUNS, arbListAndPermutation, rank } from './iam-generators';

const run = { numRuns: NUM_RUNS };
const SOURCE = { file: 't.json', line: 0 } as const;

const PRINCIPALS: TrustPrincipal[] = [
  { kind: 'AWS', value: 'arn:aws:iam::111122223333:role/a' },
  { kind: 'AWS', value: 'arn:aws:iam::111122223333:user/u' },
  { kind: 'AWS', value: 'arn:aws:iam::999988887777:role/a' },
  { kind: 'Service', value: 'lambda.amazonaws.com' },
  { kind: 'Federated', value: 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com' },
];
const arbPrincipal = fc.constantFrom(...PRINCIPALS);

const ENTRIES = [
  { type: '*' as const, values: ['*'] },
  { type: 'AWS' as const, values: ['*'] },
  { type: 'AWS' as const, values: ['arn:aws:iam::111122223333:role/a'] },
  { type: 'AWS' as const, values: ['arn:aws:iam::111122223333:root'] },
  { type: 'AWS' as const, values: ['999988887777'] },
  { type: 'Service' as const, values: ['lambda.amazonaws.com'] },
  { type: 'Federated' as const, values: ['arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com'] },
];

const arbStatement: fc.Arbitrary<PolicyStatement> = fc.record({
  effect: fc.constantFrom('Allow' as const, 'Deny' as const),
  actions: fc.constantFrom(['sts:AssumeRole'], ['sts:*'], ['*'], ['sts:AssumeRoleWithWebIdentity'], ['s3:*']),
  notAction: fc.constant(false),
  resources: fc.constant([] as string[]),
  notResource: fc.constant(false),
  principals: fc.array(fc.constantFrom(...ENTRIES), { minLength: 1, maxLength: 2 }),
  notPrincipal: fc.boolean(),
  conditions: fc.constantFrom(
    [] as PolicyStatement['conditions'],
    [] as PolicyStatement['conditions'],
    [{ operator: 'StringEquals', key: 'sts:ExternalId', values: ['x'] }] as PolicyStatement['conditions'],
  ),
  source: fc.constant({ ...SOURCE }),
});

const arbAllow = arbStatement.map((s): PolicyStatement => ({ ...s, effect: 'Allow' }));

describe('trustAdmits: properties', () => {
  it('is independent of statement order', () => {
    fc.assert(
      fc.property(arbListAndPermutation(arbStatement, 6), arbPrincipal, ([list, permuted], principal) => {
        return trustAdmits(list, principal) === trustAdmits(permuted, principal);
      }),
      run,
    );
  });

  it('adding an Allow statement never lowers the result (deny < unknown < allow)', () => {
    fc.assert(
      fc.property(fc.array(arbStatement, { maxLength: 6 }), arbAllow, arbPrincipal, (statements, extra, principal) => {
        const before = trustAdmits(statements, principal);
        const after = trustAdmits([...statements, extra], principal);
        expect(rank(after)).toBeGreaterThanOrEqual(rank(before));
      }),
      run,
    );
  });

  it('an unconditional Deny that names the principal always denies', () => {
    fc.assert(
      fc.property(fc.array(arbStatement, { maxLength: 5 }), arbPrincipal, fc.nat(5), (statements, principal, at) => {
        const entry =
          principal.kind === 'AWS'
            ? { type: 'AWS' as const, values: [principal.value] }
            : { type: principal.kind, values: [principal.value] };
        const action = principal.kind === 'Federated' ? 'sts:AssumeRoleWithWebIdentity' : 'sts:AssumeRole';
        const hardDeny: PolicyStatement = {
          effect: 'Deny',
          actions: [action],
          notAction: false,
          resources: [],
          notResource: false,
          principals: [entry],
          notPrincipal: false,
          conditions: [],
          source: { ...SOURCE },
        };
        const list = [...statements];
        list.splice(Math.min(at, list.length), 0, hardDeny);
        return trustAdmits(list, principal) === 'deny';
      }),
      run,
    );
  });

  it('a conditional Allow never gives allow on its own', () => {
    fc.assert(
      fc.property(arbPrincipal, (principal) => {
        const action = principal.kind === 'Federated' ? 'sts:AssumeRoleWithWebIdentity' : 'sts:AssumeRole';
        const entry = { type: principal.kind, values: [principal.value] };
        const s: PolicyStatement = {
          effect: 'Allow',
          actions: [action],
          notAction: false,
          resources: [],
          notResource: false,
          principals: [entry],
          notPrincipal: false,
          conditions: [{ operator: 'StringEquals', key: 'sts:ExternalId', values: ['x'] }],
          source: { ...SOURCE },
        };
        return trustAdmits([s], principal) === 'unknown';
      }),
      run,
    );
  });

  it('never throws, for any input', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (statements, principal, action) => {
        const r = trustAdmits(statements as never, principal as never, action as never);
        return r === 'allow' || r === 'deny' || r === 'unknown';
      }),
      run,
    );
    fc.assert(fc.property(fc.anything(), (statements) => typeof publicAssume(statements as never).exposed === 'boolean'), run);
  });
});

describe('publicAssume: properties', () => {
  it('is independent of statement order', () => {
    fc.assert(
      fc.property(arbListAndPermutation(arbStatement, 6), ([list, permuted]) => {
        expect(publicAssume(permuted)).toEqual(publicAssume(list));
      }),
      run,
    );
  });

  it('adding an Allow statement never removes an exposure', () => {
    fc.assert(
      fc.property(fc.array(arbStatement, { maxLength: 6 }), arbAllow, (statements, extra) => {
        const before = publicAssume(statements);
        const after = publicAssume([...statements, extra]);
        if (before.exposed) expect(after.exposed).toBe(true);
        if (before.exposed && before.confidence === 'certain') expect(after.confidence).toBe('certain');
      }),
      run,
    );
  });

  it('without OIDC providers, exposed is exactly "an outsider is not denied", and conditional exactly when it is unknown', () => {
    const outsider: TrustPrincipal = { kind: 'AWS', value: 'arn:aws:iam::424242424242:role/attacker' };
    fc.assert(
      fc.property(
        fc.array(arbStatement.filter((s) => !(s.principals ?? []).some((p) => p.type === 'Federated')), { maxLength: 6 }),
        (statements) => {
          const admitted = trustAdmits(statements, outsider);
          const r = publicAssume(statements);
          expect(r.exposed).toBe(admitted !== 'deny');
          if (r.exposed) expect(r.confidence).toBe(admitted === 'allow' ? 'certain' : 'conditional');
        },
      ),
      run,
    );
  });

  it('an exposure implies that an anonymous AWS principal, or an OIDC provider, could be admitted', () => {
    const anyone: TrustPrincipal = { kind: 'AWS', value: 'arn:aws:iam::424242424242:role/attacker' };
    fc.assert(
      fc.property(fc.array(arbStatement, { maxLength: 6 }), (statements) => {
        const r = publicAssume(statements);
        const hasOidc = statements.some((s) => s.effect === 'Allow' && (s.principals ?? []).some((p) => p.type === 'Federated'));
        if (r.exposed && !hasOidc) {
          // Only the "any AWS principal" path applies, so an outsider must not be denied.
          expect(trustAdmits(statements, anyone)).not.toBe('deny');
        }
      }),
      run,
    );
  });
});
