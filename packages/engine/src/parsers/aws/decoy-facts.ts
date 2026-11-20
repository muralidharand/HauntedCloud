/**
 * Facts the decoy shape check needs (.kiro/steering/decoys.md, "Graph and scan representation"): where the
 * value of a secret comes from. Facts only: no verdicts, no edges, no findings. No Node-only APIs.
 */
import { isRedacted, refsAt, valueAt, type RawResource } from '../types';

/** Address prefix of the quiet data source that generates a secret value at apply time. */
export const RANDOM_PASSWORD_DATA_PREFIX = 'data.aws_secretsmanager_random_password.';

export type SecretValueOrigin = 'generated' | 'literal-or-other';

/**
 * Value origin of an `aws_secretsmanager_secret_version`: `generated` only when its `secret_string` is redacted
 * and the redaction keeps a reference to `data.aws_secretsmanager_random_password.*`. A constant, a variable, any
 * other reference or a missing value is `literal-or-other`.
 */
export function secretValueOrigin(version: RawResource): SecretValueOrigin {
  const value = valueAt(version, 'secret_string');
  if (isRedacted(value) && typeof value.ref === 'string' && value.ref.startsWith(RANDOM_PASSWORD_DATA_PREFIX)) return 'generated';
  return 'literal-or-other';
}

/** The `aws_secretsmanager_secret_version` resources that point at `secretAddress` through `secret_id`, sorted. */
export function versionsOfSecret(secretAddress: string, raws: Iterable<RawResource>): RawResource[] {
  return [...raws]
    .filter((r) => r.awsType === 'aws_secretsmanager_secret_version' && refsAt(r, 'secret_id').includes(secretAddress))
    .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
}

/** True when the secret has at least one version and every version has a generated value. */
export function hasOnlyGeneratedValues(secretAddress: string, raws: Iterable<RawResource>): boolean {
  const versions = versionsOfSecret(secretAddress, raws);
  return versions.length > 0 && versions.every((v) => secretValueOrigin(v) === 'generated');
}
