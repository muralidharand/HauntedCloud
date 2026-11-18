import { describe, expect, it } from 'vitest';
import { alertsFor, hasEnabledDetector } from '../../src/detection/alerts';
import type { GuardDutyFacts } from '../../src/detection/facts-types';
import { edge, node } from '../analysis/graph-helpers';

const detector = (enabled: GuardDutyFacts['enabled']): GuardDutyFacts => ({ kind: 'guardduty', enabled });
const ec2 = { ...node('compute:aws_instance.web', 'compute'), subtype: 'ec2' };
const lambda = { ...node('compute:aws_lambda_function.fn', 'compute'), subtype: 'lambda' };
const role = node('identity:aws_iam_role.r', 'identity');
const data = node('data:aws_s3_bucket.b', 'data', 0.9);

describe('alerts (GuardDuty)', () => {
  it('lists the verified finding families only with an enabled detector', () => {
    expect(alertsFor(edge(ec2.id, role.id, 'runs-as'), ec2, role, [detector(true)])).toEqual(['UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration']);
    expect(alertsFor(edge(lambda.id, role.id, 'runs-as'), lambda, role, [detector(true)])).toEqual(['UnauthorizedAccess:IAMUser/ResourceCredentialExfiltration']);
    expect(alertsFor(edge(role.id, role.id, 'escalate'), role, role, [detector(true)])).toEqual(['PrivilegeEscalation:IAMUser/AnomalousBehavior']);
  });
  it('an absent, disabled or Unknown detector lists nothing', () => {
    const e = edge(ec2.id, role.id, 'runs-as');
    expect(alertsFor(e, ec2, role, [])).toEqual([]);
    expect(alertsFor(e, ec2, role, [detector(false)])).toEqual([]);
    expect(alertsFor(e, ec2, role, [detector('unknown')])).toEqual([]);
    expect(hasEnabledDetector([detector(false), detector(true)])).toBe(true);
  });
  it('an edge without an alert row has no alerts', () => {
    expect(alertsFor(edge(role.id, data.id, 'read'), role, data, [detector(true)])).toEqual([]);
  });
});
