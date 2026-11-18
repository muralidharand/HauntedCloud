import { describe, expect, it } from 'vitest';
import { flowLogVerdict, type FlowLog } from '../../src/detection/flow-log';
import type { FlowLogFacts } from '../../src/detection/facts-types';

const flow = (scope: FlowLogFacts['scope'], traffic: FlowLogFacts['traffic'], address = 'aws_flow_log.f'): FlowLog => ({ address, facts: { kind: 'flow-log', scope, traffic } });
const node = { vpc: 'aws_vpc.main', subnets: ['aws_subnet.public'] };

describe('vpc-flow', () => {
  it('no flow log in the plan is false (no-source), even when the node placement is unknown', () => {
    expect(flowLogVerdict([], node)).toEqual({ logged: false, reason: 'no-source' });
    expect(flowLogVerdict([], 'unknown')).toEqual({ logged: false, reason: 'no-source' });
  });
  it('a VPC flow log on the node VPC records ACCEPT and ALL traffic', () => {
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ALL')], node)).toEqual({ logged: true, reason: 'covered' });
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ACCEPT')], node).logged).toBe(true);
  });
  it('REJECT-only traffic does not record a successful connection: false', () => {
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'REJECT')], node)).toEqual({ logged: false, reason: 'scope-mismatch' });
  });
  it('a flow log on another VPC or subnet is false (scope-mismatch)', () => {
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.other' }, 'ALL')], node).logged).toBe(false);
    expect(flowLogVerdict([flow({ subnet: 'aws_subnet.private' }, 'ALL')], node).logged).toBe(false);
  });
  it('a subnet flow log covers a node in that subnet; a node in several subnets is covered only when all are', () => {
    expect(flowLogVerdict([flow({ subnet: 'aws_subnet.public' }, 'ALL')], node).logged).toBe(true);
    const lb = { vpc: 'aws_vpc.main', subnets: ['aws_subnet.a', 'aws_subnet.b'] };
    expect(flowLogVerdict([flow({ subnet: 'aws_subnet.a' }, 'ALL')], lb).logged).toBeNull();
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ALL')], lb).logged).toBe(true);
  });
  it('an interface scope, an Unknown scope and an Unknown traffic type are null', () => {
    expect(flowLogVerdict([flow('interface', 'ALL')], node)).toEqual({ logged: null, reason: 'unknown-config' });
    expect(flowLogVerdict([flow('unknown', 'ALL')], node).logged).toBeNull();
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'unknown')], node).logged).toBeNull();
  });
  it('unknown or absent node placement is null when a flow log exists', () => {
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ALL')], 'unknown').logged).toBeNull();
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ALL')], undefined).logged).toBeNull();
  });
  it('a VPC scope with a node whose VPC is not resolved is null', () => {
    expect(flowLogVerdict([flow({ vpc: 'aws_vpc.main' }, 'ALL')], { subnets: ['aws_subnet.public'] }).logged).toBeNull();
  });
  it('several flow logs: any covering one wins, in any order', () => {
    const a = flow({ vpc: 'aws_vpc.other' }, 'ALL', 'a');
    const b = flow({ vpc: 'aws_vpc.main' }, 'ALL', 'b');
    expect(flowLogVerdict([a, b], node).logged).toBe(true);
    expect(flowLogVerdict([b, a], node).logged).toBe(true);
    expect(flowLogVerdict([a, flow('interface', 'ALL', 'c')], node).logged).toBeNull();
  });
});
