/**
 * imdsv2-required (hardening): an EC2 instance that still accepts IMDSv1 gets `metadata_options.http_tokens = "required"`.
 * It answers no fix cost rule and closes no path: it raises the weight of the `runs-as` edge (1 to 3), which lowers the
 * score of paths through the instance. It is offered as a mitigation of a residual `runs-as` step, never as part of a fix set.
 */
import type { Edge } from '../../graph/model';
import { valueAt } from '../../parsers/types';
import { addressOf } from '../context';
import type { Op, TextPlan } from '../types';
import type { FixGenerator, GeneratorResult } from './types';

export const imdsv2Required: FixGenerator = {
  id: 'imdsv2-required',
  rules: [],
  resourceTypes: ['aws_instance'],
  parameters: [],
  hardening: true,
  category: 'hardening',
  change: 'Require IMDSv2: metadata_options.http_tokens = "required".',

  applies(edge: Edge, ctx): boolean {
    return edge.kind === 'runs-as' && ctx.nodeById.get(edge.from)?.subtype === 'ec2';
  },

  propose({ ctx, edge }): GeneratorResult {
    const address = addressOf(edge.from);
    const raw = ctx.resources.get(address);
    if (raw === undefined || raw.awsType !== 'aws_instance') return { ok: false, why: 'not-applicable' };
    const current = valueAt(raw, 'metadata_options.0.http_tokens');
    const present = Array.isArray(raw.attributes.metadata_options) && raw.attributes.metadata_options.length > 0;
    if (current === 'required') return { ok: false, why: 'not-editable' };
    return {
      ok: true,
      draft: {
        site: ['imdsv2-required', address, 'metadata_options'],
        target: address,
        rule: 'hardening',
        parameters: [],
        build() {
          const ops: Op[] = present
            ? [{ op: 'set', address, path: 'metadata_options.0.http_tokens', value: 'required' }]
            : [{ op: 'set', address, path: 'metadata_options', value: [{ http_tokens: 'required' }] }];
          const textPlan: TextPlan[] = [
            {
              kind: 'set-attribute',
              address,
              block: { name: 'metadata_options', createIfMissing: false },
              attribute: 'http_tokens',
              ...(typeof current === 'string' ? { from: current } : {}),
              to: { literal: 'required' },
            },
          ];
          return { ops, textPlan, summary: `Require IMDSv2 on ${address} (metadata_options.http_tokens = "required"). This lowers the risk of the path through it but does not close it.` };
        },
      },
    };
  },
};
