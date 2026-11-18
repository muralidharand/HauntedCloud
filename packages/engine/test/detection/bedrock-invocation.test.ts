import { describe, expect, it } from 'vitest';
import { MAPPING_ROWS } from '../../src/detection/mappings';
import { loggingFactsOf } from '../../src/parsers/aws/logging-facts';
import type { RawResource } from '../../src/parsers/types';

const raw: RawResource = {
  address: 'aws_bedrock_model_invocation_logging_configuration.main',
  awsType: 'aws_bedrock_model_invocation_logging_configuration',
  attributes: {},
  refs: {},
  source: { file: 'plan.json', line: 0 },
};

describe('bedrock-invocation', () => {
  it('is parsed into the logging facts', () => {
    expect(loggingFactsOf(raw, new Map([[raw.address, raw]])).facts?.logging).toEqual({ kind: 'bedrock-invocation', enabled: true });
  });
  it('no verified mapping row uses it as a source, so it never sets `logged`', () => {
    expect(MAPPING_ROWS.filter((r) => r.source === 'bedrock-invocation')).toEqual([]);
  });
});
