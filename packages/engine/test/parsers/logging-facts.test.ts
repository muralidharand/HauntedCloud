import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGraph, NormalizedResourceSchema, type ResourceFacts } from '../../src/index';
import { mapResources } from '../../src/parsers/aws/mapper';
import { loggingFactsOf } from '../../src/parsers/aws/logging-facts';
import { statedRegionOf } from '../../src/parsers/aws/arn';
import { linkResources } from '../../src/parsers/aws/linker';
import { loadPlanResources } from '../../src/parsers/terraform-plan';
import type { RawResource, RawValue } from '../../src/parsers/types';

const unknown = (ref = 'x', refs: string[] = []): RawValue => ({ unknown: true, ref, refs });
const raw = (awsType: string, name: string, attributes: Record<string, RawValue> = {}, refs: Record<string, string[]> = {}, providerRegion?: string): RawResource => ({
  address: `${awsType}.${name}`,
  awsType,
  attributes,
  refs,
  source: { file: 'plan.json', line: 0 },
  ...(providerRegion === undefined ? {} : { providerRegion }),
});
const factsOf = (r: RawResource, others: RawResource[] = [], stages: RawResource[] = []) =>
  loggingFactsOf(r, new Map([r, ...others].map((x) => [x.address, x])), stages);
const trail = (attributes: Record<string, RawValue> = {}, providerRegion?: string): ResourceFacts | undefined =>
  factsOf(raw('aws_cloudtrail', 't', attributes, {}, providerRegion)).facts;

describe('statedRegionOf', () => {
  it('uses the own region, then the provider constant, and never a default', () => {
    expect(statedRegionOf(raw('aws_cloudtrail', 't', { region: 'eu-west-1' }, {}, 'us-east-1'))).toBe('eu-west-1');
    expect(statedRegionOf(raw('aws_cloudtrail', 't', {}, {}, 'us-east-1'))).toBe('us-east-1');
    expect(statedRegionOf(raw('aws_cloudtrail', 't'))).toBeUndefined();
  });
});

describe('aws_cloudtrail facts', () => {
  it('applies the defaults: logging on, single region, not organization, management events read and write, no data selectors', () => {
    expect(trail()?.logging).toEqual({
      kind: 'cloudtrail',
      enabled: true,
      multiRegion: false,
      organization: false,
      globalServiceEvents: true,
      management: { included: true, readWrite: 'All', evaluable: true },
      dataSelectors: [],
    });
  });
  it('records the home region only when stated', () => {
    expect(trail({}, 'us-east-1')?.region).toBe('us-east-1');
    expect(trail()?.region).toBeUndefined();
    expect(trail({}, 'us-east-1')?.logging).toMatchObject({ homeRegion: 'us-east-1' });
    expect(trail()?.logging).not.toHaveProperty('homeRegion');
  });
  it('reads enable_logging, is_multi_region_trail, is_organization_trail and include_global_service_events', () => {
    expect(trail({ enable_logging: false, is_multi_region_trail: true, is_organization_trail: true, include_global_service_events: false })?.logging).toMatchObject({
      enabled: false,
      multiRegion: true,
      organization: true,
      globalServiceEvents: false,
    });
    expect(trail({ include_global_service_events: unknown() })?.logging).toMatchObject({ globalServiceEvents: 'unknown' });
  });
  it('records the name a data event selector is compared with', () => {
    expect(factsOf(raw('aws_s3_bucket', 'b', { bucket: 'my-bucket' })).facts?.resourceName).toBe('my-bucket');
    expect(factsOf(raw('aws_lambda_function', 'f', { function_name: 'fn' })).facts?.resourceName).toBe('fn');
    expect(factsOf(raw('aws_dynamodb_table', 't', { name: 'orders' })).facts?.resourceName).toBe('orders');
    expect(factsOf(raw('aws_s3_bucket', 'b', { bucket: unknown() })).facts?.resourceName).toBeUndefined();
  });
  it('maps an Unknown attribute to unknown', () => {
    expect(trail({ enable_logging: unknown('aws_x.y', ['aws_x.y']), is_multi_region_trail: unknown() })?.logging).toMatchObject({
      enabled: 'unknown',
      multiRegion: 'unknown',
    });
  });
  it('reads classic selectors: management flag, read_write_type and data resources (arn:aws:s3 means all buckets)', () => {
    const f = trail({
      event_selector: [
        { read_write_type: 'ReadOnly', include_management_events: false, data_resource: [{ type: 'AWS::S3::Object', values: ['arn:aws:s3'] }] },
        { read_write_type: 'All', include_management_events: true, data_resource: [{ type: 'AWS::Lambda::Function', values: ['arn:aws:lambda:us-east-1:123456789012:function:b', 'arn:aws:lambda:us-east-1:123456789012:function:a'] }, { type: 'AWS::S3::Bucket', values: ['x'] }] },
      ],
    })?.logging;
    expect(f).toMatchObject({
      management: { included: true, readWrite: 'All', evaluable: true },
      dataSelectors: [
        { type: 'S3', scope: 'all', readWrite: 'ReadOnly', evaluable: true },
        { type: 'Lambda', scope: { prefixes: ['arn:aws:lambda:us-east-1:123456789012:function:a', 'arn:aws:lambda:us-east-1:123456789012:function:b'] }, readWrite: 'All', evaluable: true },
      ],
    });
  });
  it('a classic selector without management events excludes them', () => {
    expect(trail({ event_selector: [{ include_management_events: false, read_write_type: 'All' }] })?.logging).toMatchObject({
      management: { included: false },
      dataSelectors: [],
    });
  });
  it('an Unknown value in a data resource gives an unknown selector list', () => {
    expect(trail({ event_selector: [{ data_resource: [{ type: 'AWS::S3::Object', values: [unknown()] }] }] })?.logging).toMatchObject({
      dataSelectors: [{ type: 'S3', scope: 'unknown' }],
    });
    expect(trail({ event_selector: unknown() })?.logging).toMatchObject({ dataSelectors: 'unknown', management: { included: 'unknown', evaluable: false } });
  });
  const adv = (...fields: Array<Record<string, RawValue>>): RawValue => [{ name: 's', field_selector: fields }];
  it('reads advanced selectors: category, type, ARN equals / starts_with and readOnly', () => {
    const f = trail({
      advanced_event_selector: [
        { name: 'm', field_selector: [{ field: 'eventCategory', equals: ['Management'] }] },
        {
          name: 'd',
          field_selector: [
            { field: 'eventCategory', equals: ['Data'] },
            { field: 'resources.type', equals: ['AWS::S3::Object'] },
            { field: 'resources.ARN', starts_with: ['arn:aws:s3:::b/'] },
            { field: 'readOnly', equals: ['true'] },
          ],
        },
      ],
    })?.logging;
    expect(f).toMatchObject({
      management: { included: true, readWrite: 'All', evaluable: true },
      dataSelectors: [{ type: 'S3', scope: { prefixes: ['arn:aws:s3:::b/'] }, readWrite: 'ReadOnly', evaluable: true }],
    });
  });
  it('reads a Bedrock agent alias data selector', () => {
    expect(trail({ advanced_event_selector: adv({ field: 'eventCategory', equals: ['Data'] }, { field: 'resources.type', equals: ['AWS::Bedrock::AgentAlias'] }) })?.logging).toMatchObject({
      dataSelectors: [{ type: 'BedrockAgentAlias', scope: 'all', evaluable: true }],
    });
  });
  it('an advanced selector with a field the engine does not model is not evaluable', () => {
    const f = trail({
      advanced_event_selector: adv(
        { field: 'eventCategory', equals: ['Data'] },
        { field: 'resources.type', equals: ['AWS::S3::Object'] },
        { field: 'eventName', equals: ['GetObject'] },
      ),
    })?.logging;
    expect(f).toMatchObject({ dataSelectors: [{ type: 'S3', scope: 'all', evaluable: false }] });
  });
  it('advanced selectors without a management category exclude management events', () => {
    expect(trail({ advanced_event_selector: adv({ field: 'eventCategory', equals: ['Data'] }, { field: 'resources.type', equals: ['AWS::DynamoDB::Table'] }) })?.logging).toMatchObject({
      management: { included: false },
      dataSelectors: [{ type: 'DynamoDB', scope: 'all', evaluable: true }],
    });
  });
  it('warns once when an attribute cannot be read, and the fact is unknown', () => {
    const r = factsOf(raw('aws_cloudtrail', 't', { enable_logging: 'yes' }));
    expect(r.facts?.logging).toMatchObject({ enabled: 'unknown' });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('aws_cloudtrail.t');
  });
});

describe('aws_flow_log, aws_guardduty_detector, aws_bedrock_model_invocation_logging_configuration', () => {
  const vpc = raw('aws_vpc', 'main');
  const subnet = raw('aws_subnet', 'a', {}, { vpc_id: ['aws_vpc.main'] });
  it('flow log scope by reference (VPC, subnet), interface and unknown, with the traffic type', () => {
    expect(factsOf(raw('aws_flow_log', 'f', { traffic_type: 'ALL' }, { vpc_id: ['aws_vpc.main'] }), [vpc]).facts?.logging).toEqual({ kind: 'flow-log', scope: { vpc: 'aws_vpc.main' }, traffic: 'ALL' });
    expect(factsOf(raw('aws_flow_log', 'f', { traffic_type: 'REJECT' }, { subnet_id: ['aws_subnet.a'] }), [subnet]).facts?.logging).toEqual({ kind: 'flow-log', scope: { subnet: 'aws_subnet.a' }, traffic: 'REJECT' });
    expect(factsOf(raw('aws_flow_log', 'f', { traffic_type: 'ACCEPT', eni_id: 'eni-1' })).facts?.logging).toEqual({ kind: 'flow-log', scope: 'interface', traffic: 'ACCEPT' });
    expect(factsOf(raw('aws_flow_log', 'f', { vpc_id: 'vpc-123' })).facts?.logging).toEqual({ kind: 'flow-log', scope: 'unknown', traffic: 'unknown' });
    expect(factsOf(raw('aws_flow_log', 'f', { traffic_type: unknown(), vpc_id: unknown() })).facts?.logging).toEqual({ kind: 'flow-log', scope: 'unknown', traffic: 'unknown' });
  });
  it('GuardDuty detector: enable defaults to true', () => {
    expect(factsOf(raw('aws_guardduty_detector', 'd')).facts?.logging).toEqual({ kind: 'guardduty', enabled: true });
    expect(factsOf(raw('aws_guardduty_detector', 'd', { enable: false })).facts?.logging).toEqual({ kind: 'guardduty', enabled: false });
    expect(factsOf(raw('aws_guardduty_detector', 'd', { enable: unknown() })).facts?.logging).toEqual({ kind: 'guardduty', enabled: 'unknown' });
  });
  it('Bedrock invocation logging is recorded as present', () => {
    expect(factsOf(raw('aws_bedrock_model_invocation_logging_configuration', 'b')).facts?.logging).toEqual({ kind: 'bedrock-invocation', enabled: true });
  });
});

describe('API Gateway stages are folded onto the REST API', () => {
  const api = raw('aws_api_gateway_rest_api', 'api');
  const stage = (name: string, settings?: RawValue): RawResource => raw('aws_api_gateway_stage', name, settings === undefined ? {} : { access_log_settings: settings }, { rest_api_id: ['aws_api_gateway_rest_api.api'] });
  it('access log true, false, unknown', () => {
    const stages = [stage('a', [{ destination_arn: 'arn:aws:logs:us-east-1:123456789012:log-group:x' }]), stage('b'), stage('c', [{ destination_arn: unknown() }])];
    expect(factsOf(api, [], stages).facts?.logging).toEqual({ kind: 'api-stages', stages: [{ accessLog: true }, { accessLog: false }, { accessLog: 'unknown' }] });
  });
  it('through the mapper: the stage is a satellite and gives no node', () => {
    const { nodes, errors } = mapResources([api, stage('a', [{ destination_arn: 'arn:x' }])]);
    expect(nodes.map((n) => n.raw.address)).toEqual(['aws_api_gateway_rest_api.api']);
    expect(nodes[0]?.draft.detection?.logging).toEqual({ kind: 'api-stages', stages: [{ accessLog: true }] });
    expect(errors).toEqual([]);
  });
  it('no stage: no logging fact', () => {
    expect(factsOf(api).facts?.logging).toBeUndefined();
  });
});

describe('placement through references', () => {
  const vpc = raw('aws_vpc', 'main');
  const a = raw('aws_subnet', 'a', {}, { vpc_id: ['aws_vpc.main'] });
  const b = raw('aws_subnet', 'b', {}, { vpc_id: ['aws_vpc.main'] });
  it('an instance reaches its subnet and VPC', () => {
    expect(factsOf(raw('aws_instance', 'web', {}, { subnet_id: ['aws_subnet.a'] }), [a, vpc]).facts?.network).toEqual({ vpc: 'aws_vpc.main', subnets: ['aws_subnet.a'] });
  });
  it('a load balancer lists every subnet, sorted', () => {
    expect(factsOf(raw('aws_lb', 'web', {}, { 'subnets.0': ['aws_subnet.b'], 'subnets.1': ['aws_subnet.a'] }), [a, b, vpc]).facts?.network).toEqual({ vpc: 'aws_vpc.main', subnets: ['aws_subnet.a', 'aws_subnet.b'] });
  });
  it('an ECS service reads network_configuration subnets', () => {
    expect(factsOf(raw('aws_ecs_service', 's', {}, { 'network_configuration.0.subnets.0': ['aws_subnet.a'] }), [a, vpc]).facts?.network).toEqual({ vpc: 'aws_vpc.main', subnets: ['aws_subnet.a'] });
  });
  it('unresolved placement is unknown, never defaulted', () => {
    expect(factsOf(raw('aws_instance', 'web', { subnet_id: 'subnet-123' })).facts?.network).toBe('unknown');
    expect(factsOf(raw('aws_db_instance', 'db')).facts?.network).toBe('unknown');
    expect(factsOf(raw('aws_lambda_function', 'fn')).facts?.network).toBeUndefined();
  });
  it('a subnet without a resolvable VPC keeps the subnet only', () => {
    expect(factsOf(raw('aws_instance', 'web', {}, { subnet_id: ['aws_subnet.a'] }), [raw('aws_subnet', 'a')]).facts?.network).toEqual({ subnets: ['aws_subnet.a'] });
  });
});

describe('committed haunted houses', () => {
  const dir = (house: string): string => fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url));
  const load = (house: string) => loadPlanResources({ files: [{ name: `${house}/plan.json`, content: readFileSync(dir(house), 'utf8') }] }).resources;
  const draftOf = (house: string, address: string) => {
    const n = mapResources(load(house)).nodes.find((x) => x.raw.address === address);
    if (!n) throw new Error(`no node ${address}`);
    return n.draft;
  };
  it('manor: aws_instance.web to aws_subnet.public to aws_vpc.main, trail facts', () => {
    expect(draftOf('manor', 'aws_instance.web').detection?.network).toEqual({ vpc: 'aws_vpc.main', subnets: ['aws_subnet.public'] });
    expect(draftOf('manor', 'aws_cloudtrail.main').detection?.logging).toMatchObject({ kind: 'cloudtrail', enabled: true, multiRegion: false, homeRegion: 'us-east-1', dataSelectors: [] });
  });
  it('possessed-lab: the load balancer sits in both subnets of the VPC', () => {
    expect(draftOf('possessed-lab', 'aws_lb.web').detection?.network).toEqual({ vpc: 'aws_vpc.main', subnets: ['aws_subnet.a', 'aws_subnet.b'] });
  });
  it('every node draft stays valid and the graphs have no logging nodes from these plans beyond the trail', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const mapped = mapResources(load(house));
      for (const n of mapped.nodes) expect(NormalizedResourceSchema.safeParse(n.draft).success, n.raw.address).toBe(true);
      const linked = linkResources(mapped);
      const types = buildGraph(linked.resources).graph.nodes.filter((n) => n.type === 'logging').map((n) => n.subtype);
      expect(types, house).toEqual(['cloudtrail']);
    }
  });
  it('facts add no edge and no finding', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const linked = linkResources(mapResources(load(house)));
      const stripped = linked.resources.map((r) => {
        const copy = { ...r };
        delete copy.detection;
        return copy;
      });
      expect(buildGraph(stripped).graph).toEqual(buildGraph(linked.resources).graph);
    }
  });
});
