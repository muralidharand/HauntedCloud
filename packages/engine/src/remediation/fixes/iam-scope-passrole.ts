/**
 * iam-scope-passrole (FC-6): scope `iam:PassRole` to named roles WITHOUT narrowing any other action.
 *
 *  - The statement holds only `iam:PassRole`: its `Resource` entries that reach the target role are replaced.
 *  - The statement holds `iam:PassRole` next to other actions: `iam:PassRole` is removed from it (the other
 *    actions keep exactly their resources and conditions) and a new statement with only `iam:PassRole` on the
 *    named roles is appended, with a copy of the original `Condition`.
 *  - `iam:PassRole` matched only by a wildcard pattern (`iam:*`, `*`, `iam:Pass*`) cannot be split without a
 *    deny: not splittable, the step stays residual.
 */
import type { Edge } from '../../graph/model';
import type { RawValue } from '../../parsers/types';
import type { ParameterSpec } from '../parameters';
import type { Op, TextPlan } from '../types';
import { anyGlobMatch, entriesOf, isObject, nonAdminRoles, policyStatements, replacedEntries, suggestionFrom, targetArns, toList } from './common';
import type { FixGenerator, GeneratorResult } from './types';

const PASS_ROLE = 'iam:PassRole';

const PARAMETER: ParameterSpec = {
  name: 'roleArns',
  label: 'Roles that may be passed',
  description: 'The role ARNs iam:PassRole is allowed on after the fix (non-admin roles the identity really needs to pass).',
  placeholder: '<ROLE_ARN>',
  kind: 'string-list',
  itemKind: 'role-arn',
  required: true,
};

export const iamScopePassrole: FixGenerator = {
  id: 'iam-scope-passrole',
  rules: ['FC-6'],
  resourceTypes: ['aws_iam_role_policy', 'aws_iam_policy'],
  parameters: [PARAMETER],
  hardening: false,
  category: 'fix',
  change: 'Limit iam:PassRole to named non-admin roles; other actions of the statement keep their resources.',

  applies(edge: Edge): boolean {
    return edge.kind === 'pass-role';
  },

  propose({ ctx, edge, rule, source, raw }): GeneratorResult {
    if (source.statementIndex === undefined || source.attributePath !== 'policy') return { ok: false, why: 'not-editable' };
    if (raw.awsType !== 'aws_iam_role_policy' && raw.awsType !== 'aws_iam_policy') return { ok: false, why: 'not-editable' };
    const statement = policyStatements(raw, 'policy')?.[source.statementIndex];
    if (statement === undefined || !isObject(statement) || statement.Effect !== 'Allow') return { ok: false, why: 'not-editable' };
    if ('NotAction' in statement || 'NotResource' in statement || 'NotPrincipal' in statement) return { ok: false, why: 'not-editable' };

    const actions = entriesOf(statement.Action);
    const exact = actions.filter((a) => a.toLowerCase() === PASS_ROLE.toLowerCase());
    if (exact.length === 0) return { ok: false, why: actions.some((a) => anyGlobMatch([a], [PASS_ROLE])) ? 'not-splittable' : 'not-editable' };
    // A pattern such as `iam:*` next to the exact entry would still grant PassRole after the split.
    if (actions.some((a) => !exact.includes(a) && /[*?]/.test(a) && anyGlobMatch([a], [PASS_ROLE]))) return { ok: false, why: 'not-splittable' };

    const resources = entriesOf(statement.Resource);
    const targets = targetArns(ctx, edge.to);
    const matching = resources.filter((entry) => anyGlobMatch([entry], targets));
    if (matching.length === 0) return { ok: false, why: 'not-editable' };

    const others = actions.filter((a) => !exact.includes(a));
    const parameter: ParameterSpec = { ...PARAMETER, ...suggestionFrom(nonAdminRoles(ctx)) };
    const index = source.statementIndex;
    const address = source.address;
    const condition = statement.Condition;

    return {
      ok: true,
      draft: {
        site: ['iam-scope-passrole', address, 'policy', index],
        target: address,
        rule: rule.rule,
        parameters: [parameter],
        build(values) {
          const roles = toList(values.roleArns);
          if (others.length === 0) {
            const insert = roles.filter((v) => !resources.includes(v) || matching.includes(v));
            const ops: Op[] = [{ op: 'json-set', address, path: 'policy', pointer: `/Statement/${String(index)}/Resource`, value: replacedEntries(statement.Resource, matching, roles) }];
            const textPlan: TextPlan[] = [
              {
                kind: 'policy-statement',
                address,
                attribute: 'policy',
                statementIndex: index,
                expect: { actions: exact },
                field: 'Resource',
                replace: matching.map((from, i) => ({ from, to: i === 0 ? insert.map((literal) => ({ literal })) : [] })),
              },
            ];
            return { ops, textPlan, summary: `In ${address} (statement ${String(index)}), limit ${PASS_ROLE} to ${roles.join(', ')} instead of ${matching.join(', ')}.` };
          }
          const added: Record<string, RawValue> = { Effect: 'Allow', Action: [PASS_ROLE], Resource: roles };
          if (isObject(condition)) added.Condition = condition as RawValue;
          const ops: Op[] = [
            { op: 'json-remove-item', address, path: 'policy', pointer: `/Statement/${String(index)}/Action`, value: exact[0] as string },
            { op: 'json-add-statement', address, path: 'policy', statement: added },
          ];
          const textPlan: TextPlan[] = [
            {
              kind: 'policy-statement-split',
              address,
              attribute: 'policy',
              statementIndex: index,
              expect: { actions: others },
              remove: exact[0] as string,
              add: { effect: 'Allow', actions: [PASS_ROLE], resources: roles.map((literal) => ({ literal })), conditionFromOriginal: isObject(condition) },
            },
          ];
          return {
            ops,
            textPlan,
            summary: `In ${address}, move ${PASS_ROLE} out of statement ${String(index)} into a new statement limited to ${roles.join(', ')}; ${others.join(', ')} keep ${matching.join(', ')}.`,
          };
        },
      },
    };
  },
};
