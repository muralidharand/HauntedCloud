import { describe, expect, it, vi } from 'vitest';
import { makePlan } from './plan-builder';

// An unexpected exception inside the pipeline is a bug. The source must report it as one error
// Diagnostic that echoes no input value, instead of throwing or losing the other files.
vi.mock('../../src/parsers/aws/mapper', () => ({
  mapResources: () => {
    throw new TypeError('boom: EXAMPLE-SECRET-VALUE-THAT-MUST-NOT-LEAK');
  },
}));

describe('terraformPlanSource: unexpected exceptions', () => {
  it('turns an exception while mapping into one error without echoing the exception message', async () => {
    const { terraformPlanSource } = await import('../../src/parsers/terraform-plan');
    const plan = makePlan([{ address: 'aws_s3_bucket.a', values: { bucket: 'a' } }]);
    const result = terraformPlanSource.load({ files: [{ name: 'p.json', content: plan }] });
    expect(result.resources).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ source: 'terraform-plan', severity: 'error' });
    expect(result.errors[0]!.message).toContain('internal error while mapping resources (TypeError)');
    expect(JSON.stringify(result)).not.toContain('EXAMPLE-SECRET');
    expect(result.skipped).toEqual({ unsupported: {}, context: {} });
  });
});
