import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NormalizedResourceSchema, nodeId } from '../../src/index';
import { mapResources } from '../../src/parsers/aws/mapper';
import { loadPlanResources } from '../../src/parsers/terraform-plan';
import type { RawResource, RawValue } from '../../src/parsers/types';

const unknown = (ref = 'x', refs: string[] = []): RawValue => ({ unknown: true, ref, refs });
const raw = (awsType: string, name: string, attributes: Record<string, RawValue> = {}, refs: Record<string, string[]> = {}): RawResource => ({
  address: `${awsType}.${name}`,
  awsType,
  attributes,
  refs,
  source: { file: 'plan.json', line: 0 },
});
const map = (...rs: RawResource[]) => mapResources(rs);
const nodeOf = (rs: RawResource[], address: string) => {
  const n = mapResources(rs).nodes.find((x) => x.raw.address === address);
  if (!n) throw new Error(`no node ${address}`);
  return n;
};
const findingsOf = (r: RawResource, ...others: RawResource[]) => nodeOf([r, ...others], r.address).draft.findings;
const POLICY = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:*', Resource: '*' }] });
const TRUST = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] });

describe('node mapping', () => {
  it.each([
    ['aws_instance', 'compute', 'ec2'],
    ['aws_lambda_function', 'compute', 'lambda'],
    ['aws_ecs_service', 'compute', 'ecs-service'],
    ['aws_lb', 'entry', 'load-balancer'],
    ['aws_api_gateway_rest_api', 'entry', 'api-gateway'],
    ['aws_lambda_function_url', 'entry', 'lambda-url'],
    ['aws_iam_role', 'identity', 'role'],
    ['aws_iam_instance_profile', 'identity', 'instance-profile'],
    ['aws_iam_openid_connect_provider', 'identity', 'oidc-provider'],
    ['aws_iam_role_policy', 'policy', 'inline'],
    ['aws_s3_bucket', 'data', 's3'],
    ['aws_db_instance', 'data', 'rds'],
    ['aws_dynamodb_table', 'data', 'dynamodb'],
    ['aws_secretsmanager_secret', 'secret', 'secrets-manager'],
    ['aws_bedrockagent_agent', 'ai', 'bedrock-agent'],
    ['aws_cloudtrail', 'logging', 'cloudtrail'],
  ])('%s becomes a %s node of subtype %s', (awsType, type, subtype) => {
    const r = raw(awsType, 'x');
    const { nodes, errors } = map(r);
    expect(errors).toEqual([]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.draft).toMatchObject({ address: r.address, type, subtype, relationships: [], fromInternet: [] });
    expect(nodeId(type as 'compute', r.address)).toBe(`${type}:${r.address}`);
  });

  it('produces drafts the graph builder accepts, without exposure or sensitivity', () => {
    const r = raw('aws_s3_bucket', 'b', { bucket: 'b', tags: { team: 'platform' } });
    const draft = nodeOf([r], r.address).draft;
    expect(NormalizedResourceSchema.safeParse(draft).success).toBe(true);
    expect(draft.exposure).toBeUndefined();
    expect(draft.sensitivity).toBeUndefined();
    expect(draft.source).toEqual({ file: 'plan.json', line: 0 });
  });

  it('keeps the source of the raw resource, including a lineIndex-provided one', () => {
    const r = { ...raw('aws_s3_bucket', 'b'), source: { file: 'main.tf', line: 12 } };
    expect(nodeOf([r], r.address).draft.source).toEqual({ file: 'main.tf', line: 12 });
  });
});

describe('names', () => {
  const nameOf = (r: RawResource) => nodeOf([r], r.address).draft.name;
  it('uses the Name tag, then name, function_name, identifier, bucket, agent_name, then the address', () => {
    expect(nameOf(raw('aws_instance', 'a', { name: 'n', tags: { Name: 'tagged' } }))).toBe('tagged');
    expect(nameOf(raw('aws_iam_role', 'a', { name: 'role-name' }))).toBe('role-name');
    expect(nameOf(raw('aws_lambda_function', 'a', { function_name: 'fn' }))).toBe('fn');
    expect(nameOf(raw('aws_db_instance', 'a', { identifier: 'db1' }))).toBe('db1');
    expect(nameOf(raw('aws_s3_bucket', 'a', { bucket: 'bkt' }))).toBe('bkt');
    expect(nameOf(raw('aws_bedrockagent_agent', 'a', { agent_name: 'agent' }))).toBe('agent');
    expect(nameOf(raw('aws_lambda_function_url', 'a'))).toBe('aws_lambda_function_url.a');
  });
  it('skips Unknown, empty and non-string names', () => {
    expect(nameOf(raw('aws_iam_role', 'a', { name: unknown() }))).toBe('aws_iam_role.a');
    expect(nameOf(raw('aws_iam_role', 'a', { name: '' }))).toBe('aws_iam_role.a');
    expect(nameOf(raw('aws_iam_role', 'a', { name: 5 }))).toBe('aws_iam_role.a');
    expect(nameOf(raw('aws_iam_role', 'a', { name: unknown(), tags: { Name: '' } }))).toBe('aws_iam_role.a');
  });
});

describe('tags', () => {
  const tagsOf = (attributes: Record<string, RawValue>) => nodeOf([raw('aws_s3_bucket', 'b', attributes)], 'aws_s3_bucket.b').draft.tags ?? {};
  it('merges tags_all with tags (tags win), keeping only string values', () => {
    expect(tagsOf({ tags_all: { a: '1', b: '2', n: 3, u: unknown() }, tags: { b: 'override', c: '4', flag: true } })).toEqual({ a: '1', b: 'override', c: '4' });
  });
  it('ignores Unknown, redacted and malformed tag containers', () => {
    expect(tagsOf({ tags_all: unknown(), tags: { a: '1' } })).toEqual({ a: '1' });
    expect(tagsOf({ tags_all: { redacted: true }, tags: ['x'] })).toEqual({});
    expect(tagsOf({})).toEqual({});
  });
  it('keeps a "__proto__" tag as data', () => {
    const tags = tagsOf({ tags: JSON.parse('{"__proto__":"x","ok":"y"}') as RawValue });
    expect(Object.getPrototypeOf(tags)).toBe(Object.prototype);
    expect(Object.keys(tags).sort()).toEqual(['__proto__', 'ok']);
  });
});

describe('sensitivity (the shared rule in graph/sensitivity.ts)', () => {
  const sensitivityOf = (r: RawResource): number | undefined => nodeOf([r], r.address).draft.sensitivity;
  it('data nodes with a pii/customer/secret tag get 0.9', () => {
    expect(sensitivityOf(raw('aws_s3_bucket', 'b', { tags: { data_classification: 'pii' } }))).toBe(0.9);
    expect(sensitivityOf(raw('aws_db_instance', 'd', { tags: { owner: 'Customer-Team' } }))).toBe(0.9);
    expect(sensitivityOf(raw('aws_dynamodb_table', 't', { tags_all: { data_classification: 'secret' } }))).toBe(0.9);
  });
  it('a prod tag gives data nodes 0.5 (below the crown jewel threshold)', () => {
    expect(sensitivityOf(raw('aws_s3_bucket', 'b', { tags: { environment: 'prod' } }))).toBe(0.5);
  });
  it('leaves other data nodes unset (the builder defaults them to 0)', () => {
    expect(sensitivityOf(raw('aws_s3_bucket', 'b', { tags: { team: 'platform' } }))).toBeUndefined();
    expect(sensitivityOf(raw('aws_s3_bucket', 'b'))).toBeUndefined();
  });
  it('every secret gets 0.9, with or without tags', () => {
    expect(sensitivityOf(raw('aws_secretsmanager_secret', 's'))).toBe(0.9);
    expect(sensitivityOf(raw('aws_secretsmanager_secret', 's', { tags: { environment: 'prod' } }))).toBe(0.9);
  });
  it('tags on other node types do not set sensitivity', () => {
    for (const [type, attributes] of [
      ['aws_instance', {}],
      ['aws_lambda_function', {}],
      ['aws_iam_role', {}],
      ['aws_bedrockagent_agent', {}],
      ['aws_cloudtrail', {}],
    ] as const) {
      expect(sensitivityOf(raw(type, 'x', { ...attributes, tags: { data_classification: 'pii', k: 'secret' } })), type).toBeUndefined();
    }
  });
  it('only the intended resources of the committed plans are sensitive', () => {
    const sensitive = (house: string) =>
      mapResources(loadPlanResources({ files: [{ name: 'p.json', content: readFileSync(`${houseDir(house)}plan.json`, 'utf8') }] }).resources)
        .nodes.filter((n) => (n.draft.sensitivity ?? 0) > 0)
        .map((n) => n.raw.address);
    expect(sensitive('manor')).toEqual(['aws_s3_bucket.customers']);
    expect(sensitive('asylum')).toEqual(['aws_db_instance.customers', 'aws_secretsmanager_secret.db_password']);
    expect(sensitive('possessed-lab')).toEqual([
      'aws_dynamodb_table.orders',
      'aws_s3_bucket.customer_data',
      'aws_s3_bucket.tf_state',
      'aws_secretsmanager_secret.partner_keys',
    ]);
  });
});

describe('satellites, context and unsupported types', () => {
  it('folds satellites into the satellites list, with no node and no warning', () => {
    const r = map(raw('aws_security_group', 'sg'), raw('aws_lb_listener', 'l'), raw('aws_lb_target_group', 'tg'), raw('aws_api_gateway_method', 'm'), raw('aws_secretsmanager_secret_version', 'v'));
    expect(r.nodes).toEqual([]);
    expect(r.satellites.map((s) => s.address)).toEqual([
      'aws_api_gateway_method.m',
      'aws_lb_listener.l',
      'aws_lb_target_group.tg',
      'aws_secretsmanager_secret_version.v',
      'aws_security_group.sg',
    ]);
    expect(r.errors).toEqual([]);
  });

  it('skips context-only types silently and counts them', () => {
    const r = map(raw('aws_vpc', 'a'), raw('aws_subnet', 'a'), raw('aws_subnet', 'b'), raw('aws_internet_gateway', 'g'));
    expect(r.nodes).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.skipped.context).toEqual({ aws_vpc: 1, aws_subnet: 2, aws_internet_gateway: 1 });
    expect(r.skipped.unsupported).toEqual({});
  });

  it('warns once per unsupported type with the count, sorted by type', () => {
    const r = map(raw('aws_sqs_queue', 'a'), raw('aws_sqs_queue', 'b'), raw('aws_kinesis_stream', 't'), raw('aws_s3_bucket', 'ok'));
    expect(r.nodes).toHaveLength(1);
    expect(r.skipped.unsupported).toEqual({ aws_sqs_queue: 2, aws_kinesis_stream: 1 });
    expect(r.errors.map((e) => [e.severity, e.message])).toEqual([
      ['warning', 'resource type "aws_kinesis_stream" is not supported and was skipped (1 resource)'],
      ['warning', 'resource type "aws_sqs_queue" is not supported and was skipped (2 resources)'],
    ]);
  });

  it('survives a type called __proto__ or constructor', () => {
    const r = map(raw('__proto__', 'a'), raw('constructor', 'b'));
    expect(r.nodes).toEqual([]);
    expect(Object.keys(r.skipped.unsupported).sort()).toEqual(['__proto__', 'constructor']);
    expect(r.errors).toHaveLength(2);
  });
});

describe('findings', () => {
  describe('aws_instance', () => {
    const f = (attributes: Record<string, RawValue>) => findingsOf(raw('aws_instance', 'i', attributes));
    it('flags IMDSv1 only for http_tokens = optional', () => {
      expect(f({ metadata_options: [{ http_tokens: 'optional' }] })).toEqual(['ec2:imdsv1']);
      expect(f({ metadata_options: [{ http_tokens: 'required' }] })).toEqual([]);
      expect(f({})).toEqual([]);
      expect(f({ metadata_options: [{ http_tokens: unknown() }] })).toEqual(['unknown:metadata_options.http_tokens']);
    });
    it('flags a public IP, and an unknown one', () => {
      expect(f({ associate_public_ip_address: true })).toEqual(['ec2:public-ip']);
      expect(f({ associate_public_ip_address: false })).toEqual([]);
      expect(f({ associate_public_ip_address: unknown() })).toEqual(['unknown:associate_public_ip_address']);
    });
    it('sorts and de-duplicates findings', () => {
      expect(f({ associate_public_ip_address: true, metadata_options: [{ http_tokens: 'optional' }] })).toEqual(['ec2:imdsv1', 'ec2:public-ip']);
    });
  });

  describe('aws_lb', () => {
    const f = (attributes: Record<string, RawValue>) => findingsOf(raw('aws_lb', 'lb', attributes));
    it('is internet facing unless internal = true (the provider default is false)', () => {
      expect(f({ internal: false })).toEqual(['lb:internet-facing']);
      expect(f({})).toEqual(['lb:internet-facing']);
      expect(f({ internal: null })).toEqual(['lb:internet-facing']);
      expect(f({ internal: true })).toEqual([]);
      expect(f({ internal: unknown() })).toEqual(['unknown:internal']);
    });
  });

  describe('aws_lambda_function_url', () => {
    const f = (attributes: Record<string, RawValue>) => findingsOf(raw('aws_lambda_function_url', 'u', attributes));
    it('flags authorization_type NONE only', () => {
      expect(f({ authorization_type: 'NONE' })).toEqual(['lambda:url-auth-none']);
      expect(f({ authorization_type: 'AWS_IAM' })).toEqual([]);
      expect(f({ authorization_type: unknown() })).toEqual(['unknown:authorization_type']);
    });
  });

  describe('aws_api_gateway_rest_api', () => {
    const api = raw('aws_api_gateway_rest_api', 'chat');
    const method = (name: string, attributes: Record<string, RawValue>, apiAddress = api.address) =>
      raw('aws_api_gateway_method', name, attributes, { rest_api_id: [apiAddress] });
    it('flags a method of this API with authorization NONE and no authorizer', () => {
      expect(findingsOf(api, method('m', { authorization: 'NONE' }))).toEqual(['apigw:method-no-auth']);
      expect(findingsOf(api, method('m', { authorization: 'NONE', authorizer_id: null }))).toEqual(['apigw:method-no-auth']);
    });
    it('does not flag authenticated methods, methods with an authorizer, or methods of another API', () => {
      expect(findingsOf(api, method('m', { authorization: 'AWS_IAM' }))).toEqual([]);
      expect(findingsOf(api, method('m', { authorization: 'NONE', authorizer_id: 'abc' }))).toEqual([]);
      expect(findingsOf(api, method('m', { authorization: 'NONE' }, 'aws_api_gateway_rest_api.other'))).toEqual([]);
      expect(findingsOf(api)).toEqual([]);
    });
    it('reports an unknown authorization and flags when any method is open', () => {
      expect(findingsOf(api, method('a', { authorization: unknown() }))).toEqual(['unknown:authorization']);
      expect(findingsOf(api, method('a', { authorization: 'AWS_IAM' }), method('b', { authorization: 'NONE' }))).toEqual(['apigw:method-no-auth']);
    });
  });

  describe('aws_db_instance', () => {
    const db = (attributes: Record<string, RawValue>) => raw('aws_db_instance', 'db', attributes);
    it('flags public access and explicit lack of encryption', () => {
      expect(findingsOf(db({ publicly_accessible: true }))).toEqual(['rds:publicly-accessible']);
      expect(findingsOf(db({ publicly_accessible: false }))).toEqual([]);
      expect(findingsOf(db({ publicly_accessible: unknown() }))).toEqual(['unknown:publicly_accessible']);
      expect(findingsOf(db({ storage_encrypted: false }))).toEqual(['rds:unencrypted']);
      expect(findingsOf(db({ storage_encrypted: true }))).toEqual([]);
      expect(findingsOf(db({ storage_encrypted: null }))).toEqual([]);
      expect(findingsOf(db({ storage_encrypted: unknown() }))).toEqual(['unknown:storage_encrypted']);
    });
    it('reports an unknown IAM database authentication flag', () => {
      expect(findingsOf(db({ iam_database_authentication_enabled: unknown() }))).toEqual(['unknown:iam_database_authentication_enabled']);
      expect(findingsOf(db({ iam_database_authentication_enabled: true }))).toEqual([]);
    });
    it('flags a managed master password only when no secret in the plan refers to the instance', () => {
      const managed = db({ manage_master_user_password: true });
      expect(findingsOf(managed)).toEqual(['rds:managed-master-secret']);
      expect(findingsOf(db({ manage_master_user_password: false }))).toEqual([]);
      expect(findingsOf(db({ manage_master_user_password: null }))).toEqual([]);
      const version = raw('aws_secretsmanager_secret_version', 'v', {}, { secret_string: [managed.address] });
      expect(findingsOf(managed, version)).toEqual([]);
      const unrelated = raw('aws_secretsmanager_secret_version', 'v', {}, { secret_string: ['aws_db_instance.other'] });
      expect(findingsOf(managed, unrelated)).toEqual(['rds:managed-master-secret']);
    });
  });

  it('flags a public S3 ACL', () => {
    expect(findingsOf(raw('aws_s3_bucket', 'b', { acl: 'public-read' }))).toEqual(['s3:public-acl']);
    expect(findingsOf(raw('aws_s3_bucket', 'b', { acl: 'public-read-write' }))).toEqual(['s3:public-acl']);
    expect(findingsOf(raw('aws_s3_bucket', 'b', { acl: 'private' }))).toEqual([]);
  });
});

describe('policies', () => {
  it('parses a role trust policy and an inline policy into statements (patterns kept)', () => {
    const role = nodeOf([raw('aws_iam_role', 'r', { assume_role_policy: TRUST })], 'aws_iam_role.r');
    expect(role.trust).toHaveLength(1);
    expect(role.trust[0]).toMatchObject({ effect: 'Allow', actions: ['sts:AssumeRole'], principals: [{ type: 'Service', values: ['lambda.amazonaws.com'] }] });
    expect(role.statements).toEqual([]);
    const policy = nodeOf([raw('aws_iam_role_policy', 'p', { policy: POLICY })], 'aws_iam_role_policy.p');
    expect(policy.statements).toHaveLength(1);
    expect(policy.statements[0]).toMatchObject({ effect: 'Allow', actions: ['s3:*'], resources: ['*'] });
    expect(policy.trust).toEqual([]);
    expect(policy.statements[0]!.source).toEqual({ file: 'plan.json', line: 0 });
  });

  it('treats an Unknown policy as unknown: finding, warning, and no guessed statements', () => {
    const r = raw('aws_iam_role_policy', 'p', { policy: unknown('data.aws_iam_policy_document.x.json') });
    const result = map(r);
    expect(result.nodes[0]!.statements).toEqual([]);
    expect(result.nodes[0]!.draft.findings).toEqual(['unknown:policy']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ severity: 'warning' });
    expect(result.errors[0]!.message).toContain('aws_iam_role_policy.p');
  });

  it('does the same for a redacted policy and for an Unknown trust policy', () => {
    expect(findingsOf(raw('aws_iam_role_policy', 'p', { policy: { redacted: true } }))).toEqual(['unknown:policy']);
    expect(findingsOf(raw('aws_iam_role', 'r', { assume_role_policy: unknown() }))).toEqual(['unknown:policy']);
  });

  it('adds no finding when the policy attribute is simply absent', () => {
    const r = map(raw('aws_iam_role_policy', 'p'), raw('aws_iam_role', 'r', { assume_role_policy: null }));
    expect(r.errors).toEqual([]);
    expect(r.nodes.every((n) => n.draft.findings?.length === 0 && n.statements.length === 0)).toBe(true);
  });

  it('reports a malformed statement with the resource address and file, keeping the others', () => {
    const bad = JSON.stringify({ Statement: [{ Effect: 'Nope', Action: '*', Resource: '*' }, { Effect: 'Deny', Action: 's3:*', Resource: '*' }] });
    const result = mapResources([raw('aws_iam_role_policy', 'p', { policy: bad })]);
    expect(result.nodes[0]!.statements.map((s) => s.effect)).toEqual(['Deny']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ severity: 'error', file: 'plan.json' });
    expect(result.errors[0]!.message).toMatch(/^aws_iam_role_policy\.p: statement #0 dropped/);
  });
});

describe('aws_ecs_service', () => {
  const taskDefinition = raw('aws_ecs_task_definition', 'legacy', { tags: { scanner_finding: 'EXAMPLE-CVE', team: 'task' } });
  it("puts the task definition's tags under the service's own tags (service wins)", () => {
    const service = raw('aws_ecs_service', 'legacy', { name: 'svc', tags: { team: 'service' } }, { task_definition: ['aws_ecs_task_definition.legacy'] });
    expect(nodeOf([service, taskDefinition], service.address).draft.tags).toEqual({ scanner_finding: 'EXAMPLE-CVE', team: 'service' });
  });
  it('uses only the service tags without a referenced task definition', () => {
    const service = raw('aws_ecs_service', 'legacy', { name: 'svc', tags: { team: 'service' } });
    expect(nodeOf([service, taskDefinition], service.address).draft.tags).toEqual({ team: 'service' });
    const other = raw('aws_ecs_service', 's2', {}, { task_definition: ['aws_ecs_task_definition.missing'] });
    expect(nodeOf([other, taskDefinition], other.address).draft.tags).toEqual({});
  });
  it('does not make a node of the task definition itself', () => {
    expect(map(taskDefinition).nodes).toEqual([]);
    expect(map(taskDefinition).satellites).toHaveLength(1);
  });
});

describe('determinism', () => {
  it('gives the same result for any input order', () => {
    const rs = [
      raw('aws_s3_bucket', 'b', { tags: { x: '1', a: '2' } }),
      raw('aws_iam_role', 'r', { assume_role_policy: TRUST }),
      raw('aws_security_group', 'sg'),
      raw('aws_sqs_queue', 'q'),
      raw('aws_vpc', 'v'),
    ];
    const forward = mapResources(rs);
    const backward = mapResources([...rs].reverse());
    expect(backward).toEqual(forward);
    expect(forward.nodes.map((n) => n.raw.address)).toEqual(['aws_iam_role.r', 'aws_s3_bucket.b']);
  });
});

// ---------------------------------------------------------------------------
// Committed fixtures
// ---------------------------------------------------------------------------

const houseDir = (house: string): string => fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/`, import.meta.url));
const loadHouse = (house: string) =>
  loadPlanResources({ files: [{ name: `${house}/plan.json`, content: readFileSync(`${houseDir(house)}plan.json`, 'utf8') }] }).resources;
const expectedOf = (house: string) => JSON.parse(readFileSync(`${houseDir(house)}expected.json`, 'utf8')) as { attackPaths: Array<{ nodes: string[] }>; entryPoints: Array<{ node: string }>; crownJewels: string[] };

describe('committed haunted-house plans', () => {
  it.each(['manor', 'asylum', 'possessed-lab'])('%s: maps without errors or warnings', (house) => {
    const result = mapResources(loadHouse(house));
    expect(result.errors).toEqual([]);
    expect(result.skipped.unsupported).toEqual({});
  });

  it.each(['manor', 'asylum', 'possessed-lab'])('%s: every node of the answer key exists with the same id (type:address)', (house) => {
    const ids = new Set(mapResources(loadHouse(house)).nodes.map((n) => nodeId(n.draft.type, n.draft.address)));
    const expected = expectedOf(house);
    const wanted = new Set([...expected.attackPaths.flatMap((p) => p.nodes), ...expected.entryPoints.map((e) => e.node), ...expected.crownJewels]);
    wanted.delete('internet');
    for (const id of wanted) expect(ids.has(id), `${house}: ${id}`).toBe(true);
  });

  it('manor: the instance allows IMDSv1 and has a public IP; policy and trust are parsed', () => {
    const { nodes } = mapResources(loadHouse('manor'));
    const by = (a: string) => nodes.find((n) => n.raw.address === a)!;
    expect(by('aws_instance.web').draft.findings).toEqual(['ec2:imdsv1', 'ec2:public-ip']);
    expect(by('aws_instance.web').draft.name).toBe('manor-web');
    expect(by('aws_iam_role_policy.web_s3').statements[0]).toMatchObject({ effect: 'Allow', actions: ['s3:*'], resources: ['*'] });
    expect(by('aws_iam_role.web').trust[0]!.principals).toEqual([{ type: 'Service', values: ['ec2.amazonaws.com'] }]);
    expect(by('aws_s3_bucket.customers').draft.tags).toMatchObject({ data_classification: 'pii' });
    expect(nodes.map((n) => n.raw.address)).toEqual([
      'aws_cloudtrail.main',
      'aws_iam_instance_profile.web',
      'aws_iam_role.web',
      'aws_iam_role_policy.web_s3',
      'aws_instance.web',
      'aws_s3_bucket.app_assets',
      'aws_s3_bucket.customers',
    ]);
  });

  it('asylum: open function URL, no managed master secret, secret-tagged secret and pii-tagged database', () => {
    const { nodes } = mapResources(loadHouse('asylum'));
    const by = (a: string) => nodes.find((n) => n.raw.address === a)!;
    expect(by('aws_lambda_function_url.api').draft.findings).toEqual(['lambda:url-auth-none']);
    expect(by('aws_db_instance.customers').draft.findings).toEqual([]);
    expect(by('aws_db_instance.customers').draft.tags).toMatchObject({ data_classification: 'pii' });
    expect(by('aws_secretsmanager_secret.db_password').draft.tags).toMatchObject({ data_classification: 'secret' });
    const escalate = by('aws_iam_role_policy.fn_escalate').statements;
    expect(escalate.flatMap((s) => s.actions).sort()).toEqual(['iam:PassRole', 'lambda:CreateFunction', 'lambda:InvokeFunction']);
    expect(by('aws_iam_role.admin').trust[0]!.principals).toEqual([{ type: 'Service', values: ['lambda.amazonaws.com'] }]);
  });

  it('possessed-lab: open API method, internet facing load balancer, vulnerable-image tag on the service, wildcard OIDC trust', () => {
    const { nodes, satellites } = mapResources(loadHouse('possessed-lab'));
    const by = (a: string) => nodes.find((n) => n.raw.address === a)!;
    expect(by('aws_api_gateway_rest_api.chat').draft.findings).toEqual(['apigw:method-no-auth']);
    expect(by('aws_lb.web').draft.findings).toEqual(['lb:internet-facing']);
    expect(by('aws_ecs_service.legacy').draft.tags).toEqual({ scanner_finding: 'EXAMPLE-CVE-0000-0001' });
    expect(by('aws_iam_role.ci_deploy').trust[0]).toMatchObject({
      principals: [{ type: 'Federated', values: ['arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com'] }],
      conditions: [
        { operator: 'StringEquals', key: 'token.actions.githubusercontent.com:aud', values: ['sts.amazonaws.com'] },
        { operator: 'StringLike', key: 'token.actions.githubusercontent.com:sub', values: ['repo:*'] },
      ],
    });
    expect(by('aws_dynamodb_table.orders').draft.tags).toMatchObject({ data_classification: 'pii' });
    expect(satellites.map((s) => s.awsType).sort()).toEqual([
      'aws_api_gateway_integration',
      'aws_api_gateway_method',
      'aws_api_gateway_resource',
      'aws_ecs_task_definition',
      'aws_lb_listener',
      'aws_lb_target_group',
      'aws_secretsmanager_secret_version',
      'aws_security_group',
      'aws_security_group',
    ]);
  });
});
