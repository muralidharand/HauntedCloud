import { describe, expect, it } from 'vitest';
import { parsePolicyDocument } from '../../src/index';
import { ADMIN_PORTS, NET_ALL_PORTS_OPEN, NET_SERVICE_PORT_OPEN, adminPortFact } from '../../src/parsers/aws/facts';
import { coversAllPorts, isPublicAcl, isPublicSnapshot, portFindings, publicReadPolicy, readIngress, routeBlock, type IngressRule } from '../../src/parsers/aws/exposure';
import { linkResources, type LinkResult } from '../../src/parsers/aws/linker';
import { mapResources } from '../../src/parsers/aws/mapper';
import type { RawResource, RawValue } from '../../src/parsers/types';

// ---------------------------------------------------------------------------
// Builders (same style as linker.test.ts)
// ---------------------------------------------------------------------------
const unknown = (ref = 'x'): RawValue => ({ unknown: true, ref, refs: [] });
const res = (awsType: string, name: string, attributes: Record<string, RawValue> = {}, refs: Record<string, string[]> = {}): RawResource => ({
  address: `${awsType}.${name}`,
  awsType,
  attributes,
  refs,
  source: { file: 'plan.json', line: 0 },
});
const link = (...raws: RawResource[]): LinkResult => linkResources(mapResources(raws));
const get = (r: LinkResult, address: string) => {
  const found = r.resources.find((x) => x.address === address);
  if (!found) throw new Error(`no resource ${address}`);
  return found;
};
const inboundOf = (r: LinkResult, address: string, kind?: string) => (get(r, address).fromInternet ?? []).filter((x) => kind === undefined || x.kind === kind);
const findingsOf = (r: LinkResult, address: string): string[] => get(r, address).findings ?? [];
const policy = (...statements: Array<Record<string, unknown>>): string => JSON.stringify({ Version: '2012-10-17', Statement: statements });

const rule = (protocol: string, fromPort: number | undefined, toPort: number | undefined, cidr = '0.0.0.0/0'): IngressRule => ({ protocol, fromPort, toPort, cidr, source: { address: 'aws_security_group.test', attributePath: 'ingress.0' } });
const ingressBlock = (protocol: string, from: number, to: number, cidr = '0.0.0.0/0'): RawValue => ({
  protocol,
  from_port: from,
  to_port: to,
  cidr_blocks: cidr.includes(':') ? [] : [cidr],
  ipv6_cidr_blocks: cidr.includes(':') ? [cidr] : [],
});
const sg = (name: string, ingress: RawValue[]) => res('aws_security_group', name, { ingress });
const instance = (name: string, sgAddress: string, publicIp = true) =>
  res('aws_instance', name, { associate_public_ip_address: publicIp }, { vpc_security_group_ids: [sgAddress] });
const portsOf = (findings: string[]): string[] => findings.filter((f) => f.startsWith('net:'));

// ---------------------------------------------------------------------------
// Port findings (pure)
// ---------------------------------------------------------------------------
describe('portFindings', () => {
  it('the admin port list is the one in risk-scoring.md', () => {
    expect([...ADMIN_PORTS]).toEqual([22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200]);
    expect(NET_ALL_PORTS_OPEN).toBe('net:all-ports-open');
    expect(adminPortFact(22)).toBe('net:admin-port-open:22');
  });
  it('a single admin port gives one finding', () => {
    expect(portFindings([rule('tcp', 22, 22)])).toEqual(['net:admin-port-open:22']);
  });
  it('a range gives the admin ports it covers: 20-25 covers 22 only', () => {
    expect(portFindings([rule('tcp', 20, 25)])).toEqual(['net:admin-port-open:22', 'net:service-port-open']);
  });
  it('port 80 gives only the service port finding', () => {
    expect(portFindings([rule('tcp', 80, 80)])).toEqual(['net:service-port-open']);
    expect(NET_SERVICE_PORT_OPEN).toBe('net:service-port-open');
  });
  it('admin-only ranges give no service port finding, mixed ranges do', () => {
    expect(portFindings([rule('tcp', 3306, 3306)])).not.toContain('net:service-port-open');
    expect(portFindings([rule('tcp', 22, 22), rule('tcp', 3389, 3389)])).not.toContain('net:service-port-open');
    expect(portFindings([rule('tcp', 22, 22), rule('tcp', 443, 443)])).toContain('net:service-port-open');
    expect(portFindings([rule('-1', 0, 0)])).not.toContain('net:service-port-open');
    expect(portFindings([rule('tcp', 0, 65535)])).not.toContain('net:service-port-open');
    expect(portFindings([rule('icmp', 0, 65535)])).not.toContain('net:service-port-open');
    expect(portFindings([rule('tcp', undefined, undefined)])).not.toContain('net:service-port-open');
  });
  it('the explicit range 20-3400 gives the five admin ports it covers and no all-ports finding', () => {
    expect(portFindings([rule('tcp', 20, 3400)])).toEqual(['net:admin-port-open:1433', 'net:admin-port-open:1521', 'net:admin-port-open:22', 'net:admin-port-open:3306', 'net:admin-port-open:3389', 'net:service-port-open']);
  });
  it('protocol -1 gives ONLY net:all-ports-open', () => {
    expect(portFindings([rule('-1', 0, 0)])).toEqual(['net:all-ports-open']);
    expect(portFindings([rule('all', undefined, undefined)])).toEqual(['net:all-ports-open']);
  });
  it('a 0-65535 tcp range gives ONLY net:all-ports-open', () => {
    expect(portFindings([rule('tcp', 0, 65535)])).toEqual(['net:all-ports-open']);
    expect(coversAllPorts(rule('tcp', 0, 65534))).toBe(false);
  });
  it('an all-ports rule next to an explicit rule keeps both finding types', () => {
    expect(portFindings([rule('-1', 0, 0), rule('tcp', 3306, 3306)])).toEqual(['net:admin-port-open:3306', 'net:all-ports-open']);
  });
  it('icmp and rules without numeric ports give no admin findings', () => {
    expect(portFindings([rule('icmp', 0, 65535)])).toEqual([]);
    expect(portFindings([rule('tcp', undefined, undefined)])).toEqual([]);
  });
  it('is sorted and de-duplicated', () => {
    expect(portFindings([rule('tcp', 22, 22), rule('tcp', 22, 22, '::/0'), rule('udp', 22, 22)])).toEqual(['net:admin-port-open:22']);
  });
});

// ---------------------------------------------------------------------------
// readIngress (pure)
// ---------------------------------------------------------------------------
describe('readIngress', () => {
  it('reads inline blocks for 0.0.0.0/0 and ::/0 and keeps the existing evidence text', () => {
    const result = readIngress(sg('web', [ingressBlock('tcp', 80, 80), ingressBlock('tcp', 443, 443, '::/0'), ingressBlock('tcp', 22, 22, '10.0.0.0/8')]));
    expect(result.open).toEqual(['ingress tcp 443 from ::/0', 'ingress tcp 80 from 0.0.0.0/0']);
    expect(result.rules).toHaveLength(2);
    expect(result.unknown).toBe(false);
  });
  it('writes protocol -1 as "all" and ranges as from-to', () => {
    expect(readIngress(sg('a', [ingressBlock('-1', 0, 0)])).open).toEqual(['ingress all 0 from 0.0.0.0/0']);
    expect(readIngress(sg('a', [ingressBlock('tcp', 20, 25)])).open).toEqual(['ingress tcp 20-25 from 0.0.0.0/0']);
  });
  it('reads standalone rule resources', () => {
    const base = sg('web', []);
    const classic = res('aws_security_group_rule', 'r1', { type: 'ingress', protocol: 'tcp', from_port: 3306, to_port: 3306, cidr_blocks: ['0.0.0.0/0'] });
    const egress = res('aws_security_group_rule', 'r2', { type: 'egress', protocol: 'tcp', from_port: 1, to_port: 1, cidr_blocks: ['0.0.0.0/0'] });
    const v2 = res('aws_vpc_security_group_ingress_rule', 'r3', { ip_protocol: 'tcp', from_port: 5432, to_port: 5432, cidr_ipv6: '::/0' });
    const result = readIngress(base, [classic, egress, v2]);
    expect(result.open).toEqual(['ingress tcp 3306 from 0.0.0.0/0', 'ingress tcp 5432 from ::/0']);
  });
  it('flags an Unknown CIDR', () => {
    expect(readIngress(res('aws_security_group', 'u', { ingress: [{ protocol: 'tcp', from_port: 22, to_port: 22, cidr_blocks: [unknown()], ipv6_cidr_blocks: [] }] })).unknown).toBe(true);
    expect(readIngress(res('aws_security_group', 'u', { ingress: unknown() })).unknown).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Security groups through the linker
// ---------------------------------------------------------------------------
describe('security group exposure', () => {
  it('a world-open rule creates the network edge and the port findings', () => {
    const r = link(sg('web', [ingressBlock('tcp', 22, 22), ingressBlock('tcp', 80, 80)]), instance('web', 'aws_security_group.web'));
    const inbound = inboundOf(r, 'aws_instance.web', 'network');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.confidence).toBeUndefined(); // certain
    expect(inbound[0]?.evidence.statement).toContain('ingress tcp 22 from 0.0.0.0/0');
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual(['net:admin-port-open:22', 'net:service-port-open']);
  });
  it('an admin-only rule gives no service port finding', () => {
    const r = link(sg('web', [ingressBlock('tcp', 22, 22)]), instance('web', 'aws_security_group.web'));
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual(['net:admin-port-open:22']);
  });
  it('protocol -1 gives only net:all-ports-open', () => {
    const r = link(sg('web', [ingressBlock('-1', 0, 0, '::/0')]), instance('web', 'aws_security_group.web'));
    expect(inboundOf(r, 'aws_instance.web', 'network')).toHaveLength(1);
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual(['net:all-ports-open']);
  });
  it('a range 20-3400 gives the admin ports it covers and no all-ports finding', () => {
    const r = link(sg('web', [ingressBlock('tcp', 20, 3400)]), instance('web', 'aws_security_group.web'));
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual(['net:admin-port-open:1433', 'net:admin-port-open:1521', 'net:admin-port-open:22', 'net:admin-port-open:3306', 'net:admin-port-open:3389', 'net:service-port-open']);
  });
  it('findings never change the edge: same edge with and without an admin port', () => {
    const withAdmin = link(sg('web', [ingressBlock('tcp', 22, 22)]), instance('web', 'aws_security_group.web'));
    const withoutAdmin = link(sg('web', [ingressBlock('tcp', 80, 80)]), instance('web', 'aws_security_group.web'));
    const a = inboundOf(withAdmin, 'aws_instance.web', 'network')[0];
    const b = inboundOf(withoutAdmin, 'aws_instance.web', 'network')[0];
    expect(a?.weight).toBe(b?.weight);
    expect(a?.confidence).toBe(b?.confidence);
    expect(portsOf(findingsOf(withoutAdmin, 'aws_instance.web'))).toEqual(['net:service-port-open']);
  });
  it('a rule that is not world-open gives no edge and no port finding', () => {
    const r = link(sg('web', [ingressBlock('tcp', 22, 22, '10.0.0.0/8')]), instance('web', 'aws_security_group.web'));
    expect(inboundOf(r, 'aws_instance.web')).toHaveLength(0);
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual([]);
  });
  it('standalone rule resources count', () => {
    const r = link(
      sg('web', []),
      res('aws_vpc_security_group_ingress_rule', 'ssh', { ip_protocol: 'tcp', from_port: 22, to_port: 22, cidr_ipv4: '0.0.0.0/0' }, { security_group_id: ['aws_security_group.web'] }),
      instance('web', 'aws_security_group.web'),
    );
    expect(inboundOf(r, 'aws_instance.web', 'network')).toHaveLength(1);
    expect(portsOf(findingsOf(r, 'aws_instance.web'))).toEqual(['net:admin-port-open:22']);
  });
});

// ---------------------------------------------------------------------------
// RDS
// ---------------------------------------------------------------------------
describe('publicly accessible RDS', () => {
  const db = (attributes: Record<string, RawValue>, groups: string[] = ['aws_security_group.db']) =>
    res('aws_db_instance', 'db', { identifier: 'db', ...attributes }, { vpc_security_group_ids: groups });
  it('publicly_accessible = true with a world-open group gives a certain network edge and the port finding', () => {
    const r = link(sg('db', [ingressBlock('tcp', 5432, 5432)]), db({ publicly_accessible: true }));
    const inbound = inboundOf(r, 'aws_db_instance.db', 'network');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.confidence).toBeUndefined();
    expect(inbound[0]?.evidence.statement).toContain('publicly_accessible = true');
    expect(portsOf(findingsOf(r, 'aws_db_instance.db'))).toEqual(['net:admin-port-open:5432']);
  });
  it('publicly_accessible = true but no world-open group gives a conditional edge', () => {
    const r = link(sg('db', [ingressBlock('tcp', 5432, 5432, '10.0.0.0/8')]), db({ publicly_accessible: true }));
    const inbound = inboundOf(r, 'aws_db_instance.db', 'network');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.confidence).toBe('conditional');
  });
  it('publicly_accessible = true with no security group in the plan gives a certain edge', () => {
    const r = link(db({ publicly_accessible: true }, []));
    expect(inboundOf(r, 'aws_db_instance.db', 'network')[0]?.confidence).toBeUndefined();
  });
  it('publicly_accessible = false gives no edge', () => {
    const r = link(sg('db', [ingressBlock('tcp', 5432, 5432)]), db({ publicly_accessible: false }));
    expect(inboundOf(r, 'aws_db_instance.db')).toHaveLength(0);
  });
  it('an absent publicly_accessible gives no edge', () => {
    expect(inboundOf(link(sg('db', [ingressBlock('tcp', 5432, 5432)]), db({})), 'aws_db_instance.db')).toHaveLength(0);
  });
  it('an Unknown publicly_accessible gives a conditional edge and the unknown finding', () => {
    const r = link(sg('db', [ingressBlock('tcp', 5432, 5432)]), db({ publicly_accessible: unknown() }));
    expect(inboundOf(r, 'aws_db_instance.db', 'network')[0]?.confidence).toBe('conditional');
    expect(findingsOf(r, 'aws_db_instance.db')).toContain('unknown:publicly_accessible');
  });
});

// ---------------------------------------------------------------------------
// S3
// ---------------------------------------------------------------------------
describe('route helpers', () => {
  it('isPublicAcl accepts only the two public ACLs', () => {
    expect(isPublicAcl('public-read')).toBe(true);
    expect(isPublicAcl('public-read-write')).toBe(true);
    expect(isPublicAcl('private')).toBe(false);
    expect(isPublicAcl('authenticated-read')).toBe(false);
    expect(isPublicAcl(unknown())).toBe(false);
  });
  it('routeBlock: either flag of the route, known true, blocks it; Unknown does not and is reported', () => {
    const pab = (attributes: Record<string, RawValue>) => res('aws_s3_bucket_public_access_block', 'b', attributes);
    expect(routeBlock([pab({ block_public_acls: true })], 'acl').blocked).toBe(true);
    expect(routeBlock([pab({ ignore_public_acls: true })], 'acl').blocked).toBe(true);
    expect(routeBlock([pab({ block_public_policy: true })], 'acl').blocked).toBe(false);
    expect(routeBlock([pab({ block_public_policy: true })], 'policy').blocked).toBe(true);
    expect(routeBlock([pab({ restrict_public_buckets: true })], 'policy').blocked).toBe(true);
    expect(routeBlock([pab({ block_public_acls: false, ignore_public_acls: false })], 'acl').blocked).toBe(false);
    expect(routeBlock([], 'acl')).toEqual({ blocked: false, unknownFlags: [] });
    expect(routeBlock([pab({ block_public_acls: unknown(), ignore_public_acls: false })], 'acl')).toEqual({ blocked: false, unknownFlags: ['block_public_acls'] });
  });
  it('publicReadPolicy: Principal * with GetObject is public; with a condition it is conditional; others are none', () => {
    const arn = 'arn:aws:s3:::pub';
    const parse = (...s: Array<Record<string, unknown>>) => parsePolicyDocument(policy(...s), { file: 'f', line: 0 }).statements;
    const getObject = { Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: `${arn}/*` };
    expect(publicReadPolicy(parse(getObject), arn).result).toBe('public');
    expect(publicReadPolicy(parse({ ...getObject, Principal: { AWS: '*' } }), arn).result).toBe('public');
    expect(publicReadPolicy(parse({ ...getObject, Condition: { IpAddress: { 'aws:SourceIp': '10.0.0.0/8' } } }), arn).result).toBe('conditional');
    expect(publicReadPolicy(parse({ ...getObject, Principal: { AWS: 'arn:aws:iam::123456789012:root' } }), arn).result).toBe('none');
    expect(publicReadPolicy(parse({ ...getObject, Action: 's3:PutObject' }), arn).result).toBe('none');
    expect(publicReadPolicy(parse({ ...getObject, Effect: 'Deny' }), arn).result).toBe('none');
    expect(publicReadPolicy(parse({ ...getObject, Resource: 'arn:aws:s3:::other/*' }), arn).result).toBe('none');
    expect(publicReadPolicy(parse({ ...getObject, Action: 's3:*' }), arn).result).toBe('public');
  });
});

describe('public S3 buckets', () => {
  const bucket = (attributes: Record<string, RawValue> = {}) => res('aws_s3_bucket', 'pub', { bucket: 'pub', ...attributes });
  const aclFor = (acl: RawValue) => res('aws_s3_bucket_acl', 'pub', { acl }, { bucket: ['aws_s3_bucket.pub'] });
  const policyFor = (...statements: Array<Record<string, unknown>>) => res('aws_s3_bucket_policy', 'pub', { policy: policy(...statements) }, { bucket: ['aws_s3_bucket.pub'] });
  const block = (attributes: Record<string, RawValue>) => res('aws_s3_bucket_public_access_block', 'pub', attributes, { bucket: ['aws_s3_bucket.pub'] });
  const publicGet = { Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'arn:aws:s3:::pub/*' };

  it('a public-read ACL resource gives a certain read edge from the internet', () => {
    const r = link(bucket(), aclFor('public-read'));
    const inbound = inboundOf(r, 'aws_s3_bucket.pub', 'read');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.confidence).toBeUndefined();
    expect(inbound[0]?.evidence.statement).toContain('public-read');
  });
  it('the acl attribute on the bucket itself counts', () => {
    expect(inboundOf(link(bucket({ acl: 'public-read-write' })), 'aws_s3_bucket.pub', 'read')).toHaveLength(1);
  });
  it('a private ACL gives no edge', () => {
    expect(inboundOf(link(bucket(), aclFor('private')), 'aws_s3_bucket.pub')).toHaveLength(0);
    expect(inboundOf(link(bucket()), 'aws_s3_bucket.pub')).toHaveLength(0);
  });
  it('a public access block with block_public_acls = true suppresses the ACL route', () => {
    const r = link(bucket(), aclFor('public-read'), block({ block_public_acls: true, ignore_public_acls: true, block_public_policy: true, restrict_public_buckets: true }));
    expect(inboundOf(r, 'aws_s3_bucket.pub')).toHaveLength(0);
  });
  it('a block with all flags false does not suppress anything', () => {
    const r = link(bucket(), aclFor('public-read'), block({ block_public_acls: false, ignore_public_acls: false }));
    expect(inboundOf(r, 'aws_s3_bucket.pub', 'read')).toHaveLength(1);
  });
  it('an Unknown block flag does not suppress the edge and adds unknown:<flag>', () => {
    const r = link(bucket(), aclFor('public-read'), block({ block_public_acls: unknown(), ignore_public_acls: false }));
    expect(inboundOf(r, 'aws_s3_bucket.pub', 'read')).toHaveLength(1);
    expect(findingsOf(r, 'aws_s3_bucket.pub')).toContain('unknown:block_public_acls');
  });
  it('a bucket policy with Principal * and s3:GetObject gives a certain read edge', () => {
    const r = link(bucket(), policyFor(publicGet));
    const inbound = inboundOf(r, 'aws_s3_bucket.pub', 'read');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.confidence).toBeUndefined();
    expect(inbound[0]?.evidence.statement).toContain('Principal *');
  });
  it('a policy with Principal * and a Condition gives a conditional edge', () => {
    const r = link(bucket(), policyFor({ ...publicGet, Condition: { StringEquals: { 'aws:SourceVpce': 'vpce-example' } } }));
    expect(inboundOf(r, 'aws_s3_bucket.pub', 'read')[0]?.confidence).toBe('conditional');
  });
  it('a policy for a specific principal gives no edge', () => {
    const r = link(bucket(), policyFor({ ...publicGet, Principal: { AWS: 'arn:aws:iam::123456789012:role/app' } }));
    expect(inboundOf(r, 'aws_s3_bucket.pub')).toHaveLength(0);
  });
  it('restrict_public_buckets suppresses the policy route but not the ACL route', () => {
    const policyOnly = link(bucket(), policyFor(publicGet), block({ restrict_public_buckets: true }));
    expect(inboundOf(policyOnly, 'aws_s3_bucket.pub')).toHaveLength(0);
    const both = link(bucket(), policyFor(publicGet), aclFor('public-read'), block({ restrict_public_buckets: true }));
    expect(inboundOf(both, 'aws_s3_bucket.pub', 'read')).toHaveLength(1);
  });
  it('an Unknown policy gives a conditional edge and unknown:policy', () => {
    const r = link(bucket(), res('aws_s3_bucket_policy', 'pub', { policy: unknown() }, { bucket: ['aws_s3_bucket.pub'] }));
    expect(inboundOf(r, 'aws_s3_bucket.pub', 'read')[0]?.confidence).toBe('conditional');
    expect(findingsOf(r, 'aws_s3_bucket.pub')).toContain('unknown:policy');
  });
  it('two routes give ONE read edge (certain when either is certain) with both explanations', () => {
    const r = link(bucket(), aclFor('public-read'), policyFor(publicGet));
    const inbound = inboundOf(r, 'aws_s3_bucket.pub', 'read');
    expect(inbound).toHaveLength(1);
    expect(inbound[0]?.evidence.statement).toContain('public-read');
    expect(inbound[0]?.evidence.statement).toContain('Principal *');
  });
});

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------
describe('isPublicSnapshot', () => {
  it('group all is public; account ids are not', () => {
    expect(isPublicSnapshot([{ group: 'all' }])).toBe(true);
    expect(isPublicSnapshot([{ userId: '123456789012' }, { group: 'all' }])).toBe(true);
    expect(isPublicSnapshot([{ userId: '123456789012' }])).toBe(false);
    expect(isPublicSnapshot([])).toBe(false);
  });
});
