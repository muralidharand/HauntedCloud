/**
 * flow-log-add: a `network` step into a node in a VPC is recorded by a VPC flow log that covers the VPC and records
 * accepted traffic. The edit adds an `aws_flow_log` for the VPC (all traffic, S3 destination); the destination bucket
 * is a parameter because the engine never invents a log destination. It records the step: it does not alert anyone
 * and does not stop it.
 */
import { flowLogVerdict } from '../../../detection/flow-log';
import { mappingRowFor } from '../../../detection/mappings';
import { loggingFactsOf } from '../../../parsers/aws/logging-facts';
import type { RawResource } from '../../../parsers/types';
import { addressOf } from '../../context';
import type { ParameterSpec } from '../../parameters';
import type { VisibilityGenerator } from './types';
import { factsOf } from './trails';

const DESTINATION: ParameterSpec = {
  name: 'log_destination',
  label: 'Flow log bucket',
  description: 'ARN of the S3 bucket that receives the flow logs (it must already allow log delivery).',
  placeholder: '<FLOW_LOG_BUCKET_ARN>',
  kind: 'arn',
  required: true,
};

export const flowLogAdd: VisibilityGenerator = {
  id: 'flow-log-add',
  resourceTypes: ['aws_flow_log'],
  change: 'Add a VPC flow log (all traffic) for the VPC of the node.',
  propose(ctx, target) {
    if (!target.edges.some((e) => mappingRowFor(e, target.from, target.to)?.id === 'NETWORK-FLOW')) return [];
    const nodeRaw = ctx.resources.get(addressOf(target.to.id));
    const network = nodeRaw === undefined ? undefined : factsOf(ctx, nodeRaw)?.network;
    if (nodeRaw === undefined || network === undefined || network === 'unknown' || network.vpc === undefined) return [];
    const vpc = network.vpc;
    const vpcRaw = ctx.resources.get(vpc);
    const name = `${vpc.slice(vpc.indexOf('.') + 1)}_visibility`;
    let unique = name;
    for (let i = 2; ctx.resources.has(`aws_flow_log.${unique}`); i++) unique = `${name}_${i}`;
    const address = `aws_flow_log.${unique}`;
    const makeResource = (destination: string): RawResource => ({
      address,
      awsType: 'aws_flow_log',
      attributes: { traffic_type: 'ALL', log_destination_type: 's3', log_destination: destination, vpc_id: { unknown: true, ref: vpc, refs: [vpc] } },
      refs: { vpc_id: [vpc] },
      source: vpcRaw?.source ?? nodeRaw.source,
    });
    // Offer it only when a flow log like this records the step (the evaluator decides, never this generator).
    const probe = loggingFactsOf(makeResource('arn:aws:s3:::probe'), ctx.resources).facts?.logging;
    if (probe?.kind !== 'flow-log' || flowLogVerdict([{ address, facts: probe }], network).logged !== true) return [];
    return [
      {
        generator: 'flow-log-add',
        tier: 3,
        newResources: 1,
        draft: {
          site: ['flow-log-add', vpc],
          target: address,
          rule: 'visibility',
          parameters: [DESTINATION],
          build(values) {
            const destination = String(values[DESTINATION.name]);
            const resource = makeResource(destination);
            return {
              ops: [{ op: 'add-resource', resource }],
              textPlan: [
                {
                  kind: 'append-block',
                  afterAddress: vpc,
                  resourceType: 'aws_flow_log',
                  name: unique,
                  attributes: [
                    { name: 'vpc_id', value: { ref: `${vpc}.id` } },
                    { name: 'traffic_type', value: 'ALL' },
                    { name: 'log_destination_type', value: 's3' },
                    { name: 'log_destination', value: destination },
                  ],
                },
              ],
              summary: `Add ${address}: record all traffic of ${vpc} in VPC flow logs. This records the step; it does not alert anyone and does not stop it.`,
            };
          },
        },
      },
    ];
  },
};
