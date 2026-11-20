/**
 * s3-public-access-block (FC-12): a bucket that is public through its ACL or its policy gets a public access block
 * with all four flags on: a new `aws_s3_bucket_public_access_block`, or the four flags set on the one it already has.
 * A bucket that is meant to serve public content stops serving it (fix cost 2).
 */
import type { Edge } from '../../graph/model';
import { refsAt, valueAt, type RawResource } from '../../parsers/types';
import { addressOf } from '../context';
import type { Op, TextPlan } from '../types';
import type { FixGenerator, GeneratorResult } from './types';

const BLOCK_TYPE = 'aws_s3_bucket_public_access_block';
const FLAGS = ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets'] as const;

const belongsTo = (block: RawResource, bucket: RawResource): boolean => {
  if (refsAt(block, 'bucket').includes(bucket.address)) return true;
  const named = valueAt(block, 'bucket');
  return typeof named === 'string' && (named === valueAt(bucket, 'bucket') || named === bucket.address);
};

export const s3PublicAccessBlock: FixGenerator = {
  id: 's3-public-access-block',
  rules: ['FC-12'],
  resourceTypes: ['aws_s3_bucket'],
  parameters: [],
  hardening: false,
  category: 'fix',
  change: 'Turn on the four public access block flags for the bucket.',

  applies(edge: Edge): boolean {
    return edge.from === 'internet' && edge.kind === 'read';
  },

  propose({ ctx, edge, rule }): GeneratorResult {
    const address = addressOf(edge.to);
    const bucket = ctx.resources.get(address);
    if (bucket === undefined || bucket.awsType !== 'aws_s3_bucket') return { ok: false, why: 'not-applicable' };
    const existing = ctx.raw.filter((r) => r.awsType === BLOCK_TYPE && belongsTo(r, bucket));
    if (existing.length > 1) return { ok: false, why: 'not-editable' };

    if (existing.length === 1) {
      const block = existing[0] as RawResource;
      const off = FLAGS.filter((flag) => valueAt(block, flag) !== true);
      if (off.length === 0) return { ok: false, why: 'not-editable' };
      return {
        ok: true,
        draft: {
          site: ['s3-public-access-block', block.address, 'flags'],
          target: block.address,
          rule: rule.rule,
          parameters: [],
          build() {
            const ops: Op[] = off.map((flag) => ({ op: 'set', address: block.address, path: flag, value: true }));
            const textPlan: TextPlan[] = off.map((flag) => ({
              kind: 'set-attribute',
              address: block.address,
              attribute: flag,
              from: 'false',
              to: { ref: 'true' },
            }));
            return { ops, textPlan, summary: `Turn on ${off.join(', ')} in ${block.address}, so ${address} is no longer public.` };
          },
        },
      };
    }

    // A new block, named after the bucket (or with a suffix when that name is taken).
    const bucketName = address.slice(address.indexOf('.') + 1);
    const taken = (name: string): boolean => ctx.resources.has(`${BLOCK_TYPE}.${name}`);
    const name = taken(bucketName) ? `${bucketName}_access_block` : bucketName;
    if (taken(name)) return { ok: false, why: 'not-editable' };
    const newAddress = `${BLOCK_TYPE}.${name}`;
    const literalName = valueAt(bucket, 'bucket');
    return {
      ok: true,
      draft: {
        site: ['s3-public-access-block', address, 'new-block'],
        target: address,
        rule: rule.rule,
        parameters: [],
        build() {
          const resource: RawResource = {
            address: newAddress,
            awsType: BLOCK_TYPE,
            attributes: {
              bucket: typeof literalName === 'string' ? literalName : address,
              block_public_acls: true,
              block_public_policy: true,
              ignore_public_acls: true,
              restrict_public_buckets: true,
            },
            refs: { bucket: [address] },
            source: bucket.source,
          };
          const ops: Op[] = [{ op: 'add-resource', resource }];
          const textPlan: TextPlan[] = [
            {
              kind: 'append-block',
              afterAddress: address,
              resourceType: BLOCK_TYPE,
              name,
              attributes: [{ name: 'bucket', value: { ref: `${address}.id` } }, ...FLAGS.map((flag) => ({ name: flag, value: true as const }))],
            },
          ];
          return { ops, textPlan, summary: `Add ${newAddress} with all four public access block flags on for ${address}.` };
        },
      },
    };
  },
};
