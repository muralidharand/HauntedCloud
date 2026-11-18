import { describe, expect, it } from 'vitest';
import { apiGatewayVerdict } from '../../src/detection/api-gateway';
import type { ApiStagesFacts } from '../../src/detection/facts-types';

const stages = (...accessLog: Array<boolean | 'unknown'>): ApiStagesFacts => ({ kind: 'api-stages', stages: accessLog.map((a) => ({ accessLog: a })) });

describe('apigw-access', () => {
  it('no stage in the plan is null (the plan has nothing to judge)', () => {
    expect(apiGatewayVerdict(undefined)).toEqual({ logged: null, reason: 'unknown-config' });
    expect(apiGatewayVerdict(stages())).toEqual({ logged: null, reason: 'unknown-config' });
  });
  it('every stage with a destination is true', () => {
    expect(apiGatewayVerdict(stages(true, true))).toEqual({ logged: true, reason: 'covered' });
  });
  it('one stage without access logs is false: the attacker uses the quiet stage', () => {
    expect(apiGatewayVerdict(stages(true, false))).toEqual({ logged: false, reason: 'no-source' });
    expect(apiGatewayVerdict(stages(false))).toEqual({ logged: false, reason: 'no-source' });
  });
  it('an Unknown destination is null, unless another stage is provably unlogged', () => {
    expect(apiGatewayVerdict(stages(true, 'unknown'))).toEqual({ logged: null, reason: 'unknown-config' });
    expect(apiGatewayVerdict(stages('unknown', false)).logged).toBe(false);
  });
});
