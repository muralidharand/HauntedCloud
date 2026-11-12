import type { Evidence, NormalizedResource } from '../src/index';

export const ev = (line = 1, statement = 'stmt', file = 'test.tf'): Evidence => ({ file, line, statement });

export function res(
  address: string,
  overrides: Partial<NormalizedResource> = {},
): NormalizedResource {
  return {
    address,
    type: 'compute',
    subtype: 'aws_instance',
    name: address,
    source: { file: 'test.tf', line: 1 },
    ...overrides,
  };
}
