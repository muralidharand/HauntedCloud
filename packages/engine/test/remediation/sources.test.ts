import { describe, expect, it } from 'vitest';
import { edgeSourceKey, isUnsourced, type EdgeSource } from '../../src/parsers/aws/sources';
import { mapAndLink } from '../../src/parsers/map-and-link';
import { loadHouse } from './helpers';

const sourcesOf = (house: string, from: string, kind: string, to: string): readonly EdgeSource[] =>
  loadHouse(house).edgeSources.get(edgeSourceKey(from, kind, to)) ?? [];

describe('edge sources: the edges the required fixes need', () => {
  it('manor: the web role reads every bucket through one statement of aws_iam_role_policy.web_s3', () => {
    expect(sourcesOf('manor', 'aws_iam_role.web', 'read', 'aws_s3_bucket.customers')).toEqual([
      { address: 'aws_iam_role_policy.web_s3', attributePath: 'policy', statementIndex: 0 },
    ]);
    expect(sourcesOf('manor', 'aws_iam_role.web', 'read', 'aws_s3_bucket.app_assets')).toEqual([
      { address: 'aws_iam_role_policy.web_s3', attributePath: 'policy', statementIndex: 0 },
    ]);
  });

  it('asylum: the pass-role edge comes from statement 0 of aws_iam_role_policy.fn_escalate', () => {
    expect(sourcesOf('asylum', 'aws_iam_role.fn', 'pass-role', 'aws_iam_role.admin')).toEqual([
      { address: 'aws_iam_role_policy.fn_escalate', attributePath: 'policy', statementIndex: 0 },
    ]);
  });

  it('asylum: the function URL exposure names its attribute', () => {
    expect(sourcesOf('asylum', 'internet', 'invoke', 'aws_lambda_function_url.api')).toEqual([
      { address: 'aws_lambda_function_url.api', attributePath: 'authorization_type' },
    ]);
  });

  it('possessed-lab: the CI role trust, the agent tools read and the API method', () => {
    const trust = sourcesOf('possessed-lab', 'internet', 'assume', 'aws_iam_role.ci_deploy');
    expect(trust).toHaveLength(1);
    expect(trust[0]).toMatchObject({ address: 'aws_iam_role.ci_deploy', attributePath: 'assume_role_policy', statementIndex: expect.any(Number) });
    expect(trust[0]?.detail).toMatch(/:sub$/);

    const read = sourcesOf('possessed-lab', 'aws_iam_role.agent_tools', 'read', 'aws_s3_bucket.customer_data');
    expect(read.length).toBeGreaterThan(0);
    expect(read.every((s) => s.address === 'aws_iam_role_policy.agent_tools' && s.attributePath === 'policy' && !isUnsourced(s))).toBe(true);

    expect(sourcesOf('possessed-lab', 'internet', 'invoke', 'aws_api_gateway_rest_api.chat')).toEqual([
      { address: 'aws_api_gateway_method.chat', attributePath: 'authorization' },
    ]);
  });

  it('sources are the same when the resources come in another order', () => {
    const loaded = loadHouse('possessed-lab');
    const reversed = mapAndLink([...loaded.raw].reverse(), loaded.mapOptions);
    expect([...reversed.edgeSources]).toEqual([...loaded.edgeSources]);
  });
});
