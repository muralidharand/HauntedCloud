/**
 * Decoy recognition (.kiro/steering/decoys.md, "Graph and scan representation"): a resource is a decoy when it
 * carries the tag AND has the decoy shape. A tagged resource that fails the shape check is an ordinary resource
 * (a tag never hides a real resource from the scan) and is reported as a mismatch.
 *
 * Only the secret shape is implemented on the required path; the bucket and access key shapes are added with the
 * optional kinds. Pure; no Node-only APIs.
 */
import { hasOnlyGeneratedValues } from '../parsers/aws/decoy-facts';
import type { RawResource } from '../parsers/types';

export const DECOY_TAG_KEY = 'hauntedcloud:decoy';
export const DECOY_TAG_VALUE = 'true';

/** Decoy kinds the recogniser knows (generator ids of `decoys.md`). */
export type RecognisedDecoyKind = 'decoy-secret';

export interface DecoyRecognition {
  /** Address -> kind, for every resource that is a decoy. */
  decoys: ReadonlyMap<string, RecognisedDecoyKind>;
  /** Addresses of resources that carry the tag on a decoy-capable type but fail the shape check, sorted. */
  mismatches: readonly string[];
}

export const hasDecoyTag = (tags: Readonly<Record<string, string>>): boolean =>
  Object.prototype.hasOwnProperty.call(tags, DECOY_TAG_KEY) && tags[DECOY_TAG_KEY] === DECOY_TAG_VALUE;

/**
 * Classify every resource of the input. `tagsOf` reads the string tags of a resource (the mapper's reader, so the
 * recogniser and the mapper agree on what a tag is).
 */
export function recogniseDecoys(raws: readonly RawResource[], tagsOf: (raw: RawResource) => Readonly<Record<string, string>>): DecoyRecognition {
  const decoys = new Map<string, RecognisedDecoyKind>();
  const mismatches: string[] = [];
  for (const raw of raws) {
    if (raw.awsType !== 'aws_secretsmanager_secret' || !hasDecoyTag(tagsOf(raw))) continue;
    if (hasOnlyGeneratedValues(raw.address, raws)) decoys.set(raw.address, 'decoy-secret');
    else mismatches.push(raw.address);
  }
  return { decoys, mismatches: mismatches.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) };
}
