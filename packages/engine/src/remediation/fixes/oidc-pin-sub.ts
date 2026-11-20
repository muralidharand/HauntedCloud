/**
 * oidc-pin-sub (FC-3): in the trust statement that lets any repository assume the role, replace the
 * wildcard `sub` condition value with one repository and branch:
 * `repo:<owner>/<repo>:ref:refs/heads/<branch>`.
 */
import type { Edge } from '../../graph/model';
import type { ParameterSpec } from '../parameters';
import { encodePointerSegment } from '../apply';
import type { Op, ParameterValue, TextPlan } from '../types';
import { entriesOf, isObject, policyStatements } from './common';
import type { FixGenerator, GeneratorResult } from './types';

const REPO: ParameterSpec = {
  name: 'repo',
  label: 'Repository',
  description: 'The one GitHub repository (<owner>/<name>) that may assume this role.',
  placeholder: '<REPO_OWNER>/<REPO_NAME>',
  kind: 'repo',
  required: true,
};
const BRANCH: ParameterSpec = {
  name: 'branch',
  label: 'Branch',
  description: 'The one branch of that repository whose workflows may assume this role.',
  placeholder: '<BRANCH>',
  kind: 'branch',
  required: true,
};

const first = (value: ParameterValue | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

export const oidcPinSub: FixGenerator = {
  id: 'oidc-pin-sub',
  rules: ['FC-3'],
  resourceTypes: ['aws_iam_role'],
  parameters: [REPO, BRANCH],
  hardening: false,
  category: 'fix',
  change: 'Pin the OIDC sub condition of the trust policy to one repository and branch.',

  applies(edge: Edge): boolean {
    return edge.kind === 'assume' && edge.from === 'internet';
  },

  propose({ rule, source, raw }): GeneratorResult {
    if (raw.awsType !== 'aws_iam_role' || source.attributePath !== 'assume_role_policy') return { ok: false, why: 'not-applicable' };
    if (source.statementIndex === undefined || source.detail === undefined) return { ok: false, why: 'not-editable' };
    const statement = policyStatements(raw, 'assume_role_policy')?.[source.statementIndex];
    if (statement === undefined || !isObject(statement) || statement.Effect !== 'Allow' || !isObject(statement.Condition)) return { ok: false, why: 'not-editable' };

    // `detail` is `<operator>:<key>`; operators never contain ':' but keys do.
    const colon = source.detail.indexOf(':');
    const operator = source.detail.slice(0, colon);
    const key = source.detail.slice(colon + 1);
    const block = (statement.Condition as Record<string, unknown>)[operator];
    if (!isObject(block) || !(key in block)) return { ok: false, why: 'not-editable' };
    const current = entriesOf(block[key]);
    if (current.length === 0 || !current.some((v) => v.includes('*'))) return { ok: false, why: 'not-editable' };

    const index = source.statementIndex;
    const address = source.address;
    return {
      ok: true,
      draft: {
        site: ['oidc-pin-sub', address, 'assume_role_policy', index, source.detail],
        target: address,
        rule: rule.rule,
        parameters: [REPO, BRANCH],
        build(values) {
          const pinned = `repo:${first(values.repo)}:ref:refs/heads/${first(values.branch)}`;
          const ops: Op[] = [
            {
              op: 'json-set',
              address,
              path: 'assume_role_policy',
              pointer: `/Statement/${String(index)}/Condition/${encodePointerSegment(operator)}/${encodePointerSegment(key)}`,
              value: pinned,
            },
          ];
          const textPlan: TextPlan[] = [
            {
              kind: 'policy-statement',
              address,
              attribute: 'assume_role_policy',
              statementIndex: index,
              expect: { conditionKey: key },
              field: 'ConditionValue',
              conditionPath: [operator, key],
              replace: current.map((from, i) => ({ from, to: i === 0 ? [{ literal: pinned }] : [] })),
            },
          ];
          return { ops, textPlan, summary: `In the trust policy of ${address} (statement ${String(index)}), replace ${current.join(', ')} for ${key} with ${pinned}.` };
        },
      },
    };
  },
};
