/**
 * iam-scope-wildcard (FC-5, FC-7, FC-8): in the one policy statement that gives an identity access to a
 * resource, replace the `Resource` entries that reach the edge target (a wildcard, or the target's own ARN)
 * with the resource the identity should keep.
 *
 * The change applies to the whole statement: every action in it is narrowed. The summary says which.
 */
import type { Edge } from '../../graph/model';
import type { ParameterSpec } from '../parameters';
import type { Op, TextPlan } from '../types';
import { anyGlobMatch, entriesOf, isObject, policyStatements, replacedEntries, sameServiceCandidates, suggestionFrom, targetArns, toList } from './common';
import type { FixGenerator, GeneratorResult } from './types';

const RULES = ['FC-5', 'FC-7', 'FC-8'] as const;
const KINDS = new Set(['read', 'write', 'escalate', 'invoke']);

const PARAMETER: ParameterSpec = {
  name: 'resources',
  label: 'Resources the identity keeps',
  description: 'The ARNs this statement should allow instead (for example the application\'s own bucket and its objects).',
  placeholder: '<RESOURCE_ARN>',
  kind: 'string-list',
  itemKind: 'arn',
  required: true,
};

export const iamScopeWildcard: FixGenerator = {
  id: 'iam-scope-wildcard',
  rules: RULES,
  resourceTypes: ['aws_iam_role_policy', 'aws_iam_policy'],
  parameters: [PARAMETER],
  hardening: false,
  category: 'fix',
  change: 'Replace the Resource entries of the statement that reaches the target with the resources the identity should keep.',

  applies(edge: Edge): boolean {
    return KINDS.has(edge.kind);
  },

  propose({ ctx, edge, rule, source, raw }): GeneratorResult {
    if (source.statementIndex === undefined || source.attributePath !== 'policy') return { ok: false, why: 'not-editable' };
    if (raw.awsType !== 'aws_iam_role_policy' && raw.awsType !== 'aws_iam_policy') return { ok: false, why: 'not-editable' };
    const statements = policyStatements(raw, 'policy');
    const statement = statements?.[source.statementIndex];
    if (statement === undefined || !isObject(statement) || statement.Effect !== 'Allow' || 'NotResource' in statement || 'NotAction' in statement) return { ok: false, why: 'not-editable' };

    const resources = entriesOf(statement.Resource);
    const targets = targetArns(ctx, edge.to);
    const matching = resources.filter((entry) => anyGlobMatch([entry], targets));
    if (matching.length === 0) return { ok: false, why: 'not-editable' };
    const actions = entriesOf(statement.Action);
    const targetNode = ctx.nodeById.get(edge.to);
    if (targetNode === undefined) return { ok: false, why: 'not-editable' };

    const parameter: ParameterSpec = { ...PARAMETER, ...suggestionFrom(sameServiceCandidates(ctx, targetNode)) };
    const index = source.statementIndex;
    const address = source.address;

    return {
      ok: true,
      draft: {
        site: ['iam-scope-wildcard', address, 'policy', index],
        target: address,
        rule: rule.rule,
        parameters: [parameter],
        build(values) {
          const keep = toList(values.resources);
          // entries the statement already holds are not written twice
          const insert = keep.filter((v) => !resources.includes(v) || matching.includes(v));
          const ops: Op[] = [{ op: 'json-set', address, path: 'policy', pointer: `/Statement/${String(index)}/Resource`, value: replacedEntries(statement.Resource, matching, keep) }];
          const textPlan: TextPlan[] = [
            {
              kind: 'policy-statement',
              address,
              attribute: 'policy',
              statementIndex: index,
              expect: { actions },
              field: 'Resource',
              replace: matching.map((from, i) => ({ from, to: i === 0 ? insert.map((literal) => ({ literal })) : [] })),
            },
          ];
          return {
            ops,
            textPlan,
            summary: `In ${address} (statement ${String(index)}), replace ${matching.join(', ')} with ${keep.join(', ')} for ${actions.join(', ')} (${rule.rule}: ${rule.fix}).`,
          };
        },
      },
    };
  },
};
