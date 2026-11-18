import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { scan } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import type { RawResource, RawValue } from '../../src/parsers/types';
import { applyOps, proposeVisibility, type FixPlan, type ParameterValues } from '../../src/remediation';
import { contextFromRaw, loadHouse } from '../remediation/helpers';

/**
 * Property 21 (detection-coverage.md): applying a visibility fix never lowers the number of true edges, never changes
 * the attack paths, and the targeted step becomes true. Plans are the three houses with a randomly changed trail
 * (removed, disabled, single or multi-region, another Region, classic or advanced selectors) and optional stage.
 */
const seed = process.env['FC_SEED'] === undefined ? undefined : Number(process.env['FC_SEED']);
const run = { numRuns: 40, ...(seed === undefined ? {} : { seed }) };

const STAGE: RawResource = {
  address: 'aws_api_gateway_stage.prod',
  awsType: 'aws_api_gateway_stage',
  attributes: { stage_name: 'prod' },
  refs: { rest_api_id: ['aws_api_gateway_rest_api.chat'] },
  source: { file: 'possessed-lab/plan.json', line: 0 },
};

const arbTrailChange = fc.record({
  remove: fc.boolean(),
  enable_logging: fc.boolean(),
  is_multi_region_trail: fc.boolean(),
  region: fc.constantFrom(undefined, 'us-east-1', 'eu-west-1'),
  include_global_service_events: fc.boolean(),
  selectors: fc.constantFrom<RawValue | undefined>(
    undefined,
    [{ include_management_events: true, read_write_type: 'All' }],
    [{ include_management_events: true, read_write_type: 'ReadOnly', data_resource: [{ type: 'AWS::S3::Object', values: ['arn:aws:s3:::someone-else/'] }] }],
    [{ include_management_events: false, read_write_type: 'All' }],
  ),
  advanced: fc.boolean(),
});

const PARAMS: Record<string, string> = {
  s3_bucket_name: 'example-trail-logs',
  log_destination: 'arn:aws:s3:::example-flow-logs',
  arn: 'arn:aws:logs:us-east-1:123456789012:log-group:example',
};

const trueEdges = (r: { graph: { edges: Array<{ logged: boolean | null }> } }): number => r.graph.edges.filter((e) => e.logged === true).length;
const resetLogged = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/"logged":(true|false)/g, '"logged":null')) as T;

describe('property 21: a visibility fix only adds visibility', () => {
  it('never lowers the true edges, never changes the attack paths, and makes the targeted step true', () => {
    fc.assert(
      fc.property(fc.constantFrom('manor', 'asylum', 'possessed-lab'), arbTrailChange, fc.boolean(), (house, change, withStage) => {
        const h = loadHouse(house);
        let raw = h.raw.map((r): RawResource | null => {
          if (r.awsType !== 'aws_cloudtrail') return r;
          if (change.remove) return null;
          const attributes: Record<string, RawValue> = { ...r.attributes, enable_logging: change.enable_logging, is_multi_region_trail: change.is_multi_region_trail, include_global_service_events: change.include_global_service_events };
          if (change.region !== undefined) attributes.region = change.region;
          if (change.selectors !== undefined) {
            if (change.advanced) attributes.advanced_event_selector = [{ name: 'mgmt', field_selector: [{ field: 'eventCategory', equals: ['Management'] }] }];
            else attributes.event_selector = change.selectors;
          }
          return { ...r, attributes };
        }).filter((r): r is RawResource => r !== null);
        if (withStage && house === 'possessed-lab') raw = [...raw, STAGE];
        const ctx = contextFromRaw(raw, h, h.requiredAccess, h.tf);
        const before = ctx.scan;
        const silent = before.detection.paths.flatMap((p) => p.steps).filter((s) => s.logged === false);
        for (const step of silent) {
          const key = `${step.from}|${step.to}`;
          const first = proposeVisibility(ctx, key);
          for (const plan of first.plans) {
            const values: ParameterValues = { [plan.proposals[0]!.id]: PARAMS };
            const ready: FixPlan = proposeVisibility(ctx, key, values).plans.find((p) => p.proposals[0]!.id === plan.proposals[0]!.id)!;
            if (ready.proposals[0]!.status !== 'ready') continue;
            const ops = ready.proposals.flatMap((p) => p.ops);
            const mapped = mapAndLink(applyOps(ctx.raw, ops), ctx.mapOptions);
            const after = scan({ resources: mapped.resources, ...ctx.scanInput });
            expect(trueEdges(after), `${house} ${key}`).toBeGreaterThanOrEqual(trueEdges(before));
            expect(resetLogged(after.attackPaths), `${house} ${key}`).toEqual(resetLogged(before.attackPaths));
            const targeted = after.graph.edges.filter((e) => e.from === step.from && e.to === step.to).filter((e) => before.graph.edges.find((b) => b.from === e.from && b.to === e.to && b.kind === e.kind)?.logged === false);
            expect(targeted.length).toBeGreaterThan(0);
            for (const e of targeted) expect(e.logged, `${house} ${key} ${e.kind}`).toBe(true);
          }
        }
      }),
      run,
    );
  });
});
