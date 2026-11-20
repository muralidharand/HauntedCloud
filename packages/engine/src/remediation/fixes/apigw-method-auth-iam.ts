/**
 * apigw-method-auth-iam (FC-13): an API Gateway REST method that needs no authentication is changed to
 * `authorization = "AWS_IAM"`. The caller then needs signed requests: a change of intended exposure
 * (fix cost 3), which is why the rule is FC-13.
 */
import type { Edge } from '../../graph/model';
import { valueAt } from '../../parsers/types';
import type { Op, TextPlan } from '../types';
import type { FixGenerator, GeneratorResult } from './types';

export const apigwMethodAuthIam: FixGenerator = {
  id: 'apigw-method-auth-iam',
  rules: ['FC-13'],
  resourceTypes: ['aws_api_gateway_method'],
  parameters: [],
  hardening: false,
  category: 'fix',
  change: 'Set authorization = "AWS_IAM" on the API Gateway method.',

  applies(edge: Edge): boolean {
    return edge.from === 'internet' && edge.kind === 'invoke';
  },

  propose({ rule, source, raw }): GeneratorResult {
    if (raw.awsType !== 'aws_api_gateway_method' || source.attributePath !== 'authorization') return { ok: false, why: 'not-applicable' };
    if (valueAt(raw, 'authorization') !== 'NONE') return { ok: false, why: 'not-editable' };
    const address = source.address;
    return {
      ok: true,
      draft: {
        site: ['apigw-method-auth-iam', address, 'authorization'],
        target: address,
        rule: rule.rule,
        parameters: [],
        build() {
          const ops: Op[] = [{ op: 'set', address, path: 'authorization', value: 'AWS_IAM' }];
          const textPlan: TextPlan[] = [{ kind: 'set-attribute', address, attribute: 'authorization', from: 'NONE', to: { literal: 'AWS_IAM' } }];
          return { ops, textPlan, summary: `Set authorization = "AWS_IAM" on ${address} (callers must sign their requests).` };
        },
      },
    };
  },
};
