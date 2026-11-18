/**
 * apigw-stage-access-log: a REST API is recorded by API Gateway access logs only when EVERY stage has an access log
 * destination. The edit sets `access_log_settings` on every stage of the API that lacks one; the destination (a
 * CloudWatch log group ARN) is a parameter. It records the step: it does not alert anyone and does not stop it.
 */
import { apiGatewayVerdict } from '../../../detection/api-gateway';
import { mappingRowFor } from '../../../detection/mappings';
import { loggingFactsOf } from '../../../parsers/aws/logging-facts';
import { refsAt, type RawResource } from '../../../parsers/types';
import { addressOf } from '../../context';
import type { ParameterSpec } from '../../parameters';
import type { Op, TextPlan } from '../../types';
import type { VisibilityGenerator } from './types';

const DESTINATION: ParameterSpec = {
  name: 'arn',
  label: 'Access log group',
  description: 'ARN of the CloudWatch Logs log group that receives the access logs.',
  placeholder: '<LOG_GROUP_ARN>',
  kind: 'arn',
  required: true,
};

const FORMAT = '$context.requestId $context.identity.sourceIp $context.httpMethod $context.path $context.status';

export const apigwStageAccessLog: VisibilityGenerator = {
  id: 'apigw-stage-access-log',
  resourceTypes: ['aws_api_gateway_stage'],
  change: 'Set access_log_settings with a log group on every stage of the REST API.',
  propose(ctx, target) {
    if (!target.edges.some((e) => mappingRowFor(e, target.from, target.to)?.id === 'APIGW-ACCESS')) return [];
    const api = ctx.resources.get(addressOf(target.to.id));
    if (api === undefined) return [];
    const stages = ctx.raw.filter((r) => r.awsType === 'aws_api_gateway_stage' && refsAt(r, 'rest_api_id').includes(api.address)).sort((a, b) => (a.address < b.address ? -1 : 1));
    const missing = stages.filter((s) => {
      const settings = s.attributes.access_log_settings;
      const first = Array.isArray(settings) ? settings[0] : undefined;
      const destination = first !== null && typeof first === 'object' && !Array.isArray(first) ? (first as Record<string, unknown>).destination_arn : undefined;
      return typeof destination !== 'string' || destination === '';
    });
    if (missing.length === 0) return [];
    const withDestination = (stage: RawResource, value: string): RawResource => {
      const settings = stage.attributes.access_log_settings;
      const existing = Array.isArray(settings) && settings.length > 0;
      return { ...stage, attributes: { ...stage.attributes, access_log_settings: existing ? [{ ...(settings[0] as Record<string, never>), destination_arn: value }] : [{ destination_arn: value, format: FORMAT }] } };
    };
    // Offer it only when every stage of the API would be recorded (the evaluator decides).
    const probe = stages.map((s) => (missing.includes(s) ? withDestination(s, 'arn:aws:logs:us-east-1:123456789012:log-group:probe') : s));
    const check = loggingFactsOf(api, ctx.resources, probe).facts?.logging;
    if (check?.kind !== 'api-stages' || apiGatewayVerdict(check).logged !== true) return [];
    const first = missing[0] as RawResource;
    return [
      {
        generator: 'apigw-stage-access-log',
        tier: 1,
        newResources: 0,
        draft: {
          site: ['apigw-stage-access-log', api.address],
          target: first.address,
          rule: 'visibility',
          parameters: [DESTINATION],
          build(values) {
            const destination = String(values[DESTINATION.name]);
            const ops: Op[] = [];
            const textPlan: TextPlan[] = [];
            for (const stage of missing) {
              const settings = stage.attributes.access_log_settings;
              if (Array.isArray(settings) && settings.length > 0) {
                ops.push({ op: 'set', address: stage.address, path: 'access_log_settings.0.destination_arn', value: destination });
                textPlan.push({ kind: 'set-attribute', address: stage.address, block: { name: 'access_log_settings', createIfMissing: false }, attribute: 'destination_arn', to: { literal: destination } });
              } else {
                ops.push({ op: 'set', address: stage.address, path: 'access_log_settings', value: [{ destination_arn: destination, format: FORMAT }] });
                textPlan.push({
                  kind: 'insert-block',
                  address: stage.address,
                  block: { name: 'access_log_settings', attributes: [{ name: 'destination_arn', value: destination }, { name: 'format', value: FORMAT }], children: [] },
                });
              }
            }
            return {
              ops,
              textPlan,
              summary: `Set access logs on ${missing.map((s) => s.address).join(', ')}: record calls to ${api.address} in API Gateway access logs. This records the step; it does not alert anyone and does not stop it.`,
            };
          },
        },
      },
    ];
  },
};
