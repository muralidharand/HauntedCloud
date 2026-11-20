/**
 * lambda-url-auth-iam (FC-13): a Lambda function URL with no authentication gets `authorization_type = "AWS_IAM"`.
 * Callers must then sign their requests, a change of intended exposure (fix cost 3).
 */
import type { Edge } from '../../graph/model';
import { valueAt } from '../../parsers/types';
import type { Op, TextPlan } from '../types';
import type { FixGenerator, GeneratorResult } from './types';

export const lambdaUrlAuthIam: FixGenerator = {
  id: 'lambda-url-auth-iam',
  rules: ['FC-13'],
  resourceTypes: ['aws_lambda_function_url'],
  parameters: [],
  hardening: false,
  category: 'fix',
  change: 'Set authorization_type = "AWS_IAM" on the function URL.',

  applies(edge: Edge): boolean {
    return edge.from === 'internet' && edge.kind === 'invoke';
  },

  propose({ rule, source, raw }): GeneratorResult {
    if (raw.awsType !== 'aws_lambda_function_url' || source.attributePath !== 'authorization_type') return { ok: false, why: 'not-applicable' };
    if (valueAt(raw, 'authorization_type') !== 'NONE') return { ok: false, why: 'not-editable' };
    const address = source.address;
    return {
      ok: true,
      draft: {
        site: ['lambda-url-auth-iam', address, 'authorization_type'],
        target: address,
        rule: rule.rule,
        parameters: [],
        build() {
          const ops: Op[] = [{ op: 'set', address, path: 'authorization_type', value: 'AWS_IAM' }];
          const textPlan: TextPlan[] = [{ kind: 'set-attribute', address, attribute: 'authorization_type', from: 'NONE', to: { literal: 'AWS_IAM' } }];
          return { ops, textPlan, summary: `Set authorization_type = "AWS_IAM" on ${address} (callers must sign their requests).` };
        },
      },
    };
  },
};
