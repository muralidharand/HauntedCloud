/**
 * trail-enable-logging: the management events of a silent step (secret reads, assume, escalate) are recorded by a
 * trail that is logging, includes management events, and covers the Region of the event. The edit turns on what the
 * evaluator says is missing on an existing trail (`enable_logging`, `is_multi_region_trail`,
 * `include_global_service_events`), or adds a new multi-region trail when the plan has none that can be edited.
 * It records the step: it does not alert anyone and does not stop it.
 */
import type { ManagementEvent } from '../../../detection/cloudtrail';
import { GLOBAL_SERVICE_REGION } from '../../../detection/cloudtrail';
import { mappingRowFor } from '../../../detection/mappings';
import type { RawResource } from '../../../parsers/types';
import { addressOf } from '../../context';
import type { Op, TextPlan } from '../../types';
import type { VisibilityCandidate, VisibilityGenerator } from './types';
import { TRAIL_BUCKET_PARAM, editable, existingTrails, factsOf, newTrailAddress, patchedTrail, recordsManagement } from './trails';
import { loggingFactsOf } from '../../../parsers/aws/logging-facts';

const ROWS = new Set(['SECRET', 'ASSUME', 'ESCALATE']);

export const trailEnableLogging: VisibilityGenerator = {
  id: 'trail-enable-logging',
  resourceTypes: ['aws_cloudtrail'],
  change: 'Turn on the CloudTrail logging (enabled, multi-region, global service events) that records management events for the step.',
  propose(ctx, target): VisibilityCandidate[] {
    const edges = target.edges.filter((e) => ROWS.has(mappingRowFor(e, target.from, target.to)?.id ?? ''));
    if (edges.length === 0) return [];
    const toRaw = ctx.resources.get(addressOf(target.to.id));
    const region = toRaw === undefined ? undefined : factsOf(ctx, toRaw)?.region;
    const events: ManagementEvent[] = edges.map((e) => {
      const row = mappingRowFor(e, target.from, target.to)?.id;
      if (row === 'ASSUME') return { scope: 'sts', direction: 'either' };
      if (row === 'ESCALATE') return { scope: 'iam', direction: 'either' };
      return { scope: 'regional', direction: e.kind === 'write' ? 'write' : 'read', region };
    });
    const what = [...new Set(edges.map((e) => (e.kind === 'assume' ? 'role assumptions' : e.kind === 'escalate' ? 'IAM permission changes' : 'secret access')))].join(' and ');
    const summaryFor = (where: string): string => `${where}: record ${what} in CloudTrail management events. This records the step; it does not alert anyone and does not stop it.`;
    const out: VisibilityCandidate[] = [];

    for (const trail of existingTrails(ctx)) {
      const f = trail.facts;
      if (!editable(f)) continue;
      const m = f.management;
      if (m.included !== true || !m.evaluable || m.readWrite !== 'All') continue;
      const sets: string[] = [];
      if (f.enabled === false) sets.push('enable_logging');
      let needMulti = false;
      let needGlobal = false;
      for (const ev of events) {
        if (ev.scope === 'sts') {
          needMulti = true;
          needGlobal = true;
        } else if (ev.scope === 'iam') {
          needGlobal = true;
          if (f.homeRegion !== GLOBAL_SERVICE_REGION) needMulti = true;
        } else if (region === undefined || f.homeRegion !== region) {
          needMulti = true;
        }
      }
      if (needMulti && f.multiRegion === false) sets.push('is_multi_region_trail');
      if (needGlobal && f.globalServiceEvents === false) sets.push('include_global_service_events');
      if (sets.length === 0) continue;
      const ops: Op[] = sets.map((path) => ({ op: 'set', address: trail.raw.address, path, value: true }));
      if (!events.every((event) => recordsManagement(patchedTrail(ctx, trail.raw, ops), event))) continue;
      const textPlan: TextPlan[] = sets.map((attribute) => ({ kind: 'set-attribute', address: trail.raw.address, attribute, from: 'false', to: { ref: 'true' }, insertIfMissing: true }));
      const address = trail.raw.address;
      out.push({
        generator: 'trail-enable-logging',
        tier: f.enabled === false ? 2 : 1,
        newResources: 0,
        draft: { site: ['trail-enable-logging', address, what], target: address, rule: 'visibility', parameters: [], build: () => ({ ops, textPlan, summary: summaryFor(`In ${address} (set ${sets.join(', ')} to true)`) }) },
      });
    }

    const created = newTrailAddress(ctx);
    const anchor: RawResource | undefined = toRaw ?? ctx.raw[0];
    if (anchor !== undefined) {
      const draft: VisibilityCandidate['draft'] = {
        site: ['trail-enable-logging', created.address, what],
        target: created.address,
        rule: 'visibility',
        parameters: [TRAIL_BUCKET_PARAM],
        build(values) {
          const bucket = String(values[TRAIL_BUCKET_PARAM.name]);
          const resource: RawResource = {
            address: created.address,
            awsType: 'aws_cloudtrail',
            attributes: { name: created.name, s3_bucket_name: bucket, is_multi_region_trail: true, include_global_service_events: true, enable_logging: true },
            refs: {},
            source: anchor.source,
            ...(anchor.providerRegion === undefined ? {} : { providerRegion: anchor.providerRegion }),
          };
          return {
            ops: [{ op: 'add-resource', resource }],
            textPlan: [
              {
                kind: 'append-block',
                afterAddress: anchor.address,
                resourceType: 'aws_cloudtrail',
                name: created.name,
                attributes: [
                  { name: 'name', value: created.name },
                  { name: 's3_bucket_name', value: bucket },
                  { name: 'is_multi_region_trail', value: true },
                  { name: 'include_global_service_events', value: true },
                ],
              },
            ],
            summary: summaryFor(`New multi-region trail ${created.address} (the log bucket must already allow CloudTrail to write to it)`),
          };
        },
      };
      const op = draft.build({ [TRAIL_BUCKET_PARAM.name]: 'example-trail-bucket' }).ops[0];
      const logging = op?.op === 'add-resource' ? loggingFactsOf(op.resource, ctx.resources).facts?.logging : undefined;
      if (logging?.kind === 'cloudtrail' && events.every((event) => recordsManagement(logging, event))) out.push({ generator: 'trail-enable-logging', tier: 3, newResources: 1, draft });
    }
    return out;
  },
};
