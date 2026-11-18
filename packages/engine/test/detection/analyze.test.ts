import { describe, expect, it } from 'vitest';
import { analyzeDetection, scan, type NormalizedResource } from '../../src/index';
import { selector } from './helpers';
import { cloudtrail, fromInternet, graphOf, logging, manorLike, rel, res } from './plan-helpers';

const byKey = (edges: ReturnType<typeof analyzeDetection>['edges'], key: string) => edges.find((e) => e.key === key)!;
const WEB = 'compute:aws_instance.web';
const ROLE = 'identity:aws_iam_role.web';
const BUCKET = 'data:aws_s3_bucket.customers';

describe('analyzeDetection', () => {
  it('does not mutate its input, and the annotated graph equals the input except `logged`', () => {
    const resources = manorLike([cloudtrail()]);
    const graph = graphOf(resources);
    const before = JSON.stringify(graph);
    const { graph: annotated } = analyzeDetection(graph, resources);
    expect(JSON.stringify(graph)).toBe(before);
    expect(annotated.edges.some((e) => e.logged !== null)).toBe(true);
    expect({ ...annotated, edges: annotated.edges.map((e) => ({ ...e, logged: null })) }).toEqual(graph);
  });

  it('returns edge results sorted by key, one per edge', () => {
    const resources = manorLike([cloudtrail()]);
    const { edges } = analyzeDetection(graphOf(resources), resources);
    const keys = edges.map((e) => e.key);
    expect(keys).toEqual([...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(keys).toEqual([`${WEB}|runs-as|${ROLE}`, `${ROLE}|read|${BUCKET}`, `internet|network|${WEB}`]);
  });

  it('a graph without any logging facts: absence-based false, everything else null', () => {
    const resources = manorLike();
    const { edges } = analyzeDetection(graphOf(resources), resources);
    expect(byKey(edges, `internet|network|${WEB}`)).toMatchObject({ logged: false, reason: 'no-source' });
    expect(byKey(edges, `${ROLE}|read|${BUCKET}`)).toMatchObject({ logged: false, reason: 'no-source' });
    expect(byKey(edges, `${WEB}|runs-as|${ROLE}`)).toMatchObject({ logged: null, reason: 'unverified-mapping' });
  });

  it('the Manor shape: a trail without data events leaves the S3 read false; a data event selector makes it true', () => {
    const plain = manorLike([cloudtrail()]);
    expect(byKey(analyzeDetection(graphOf(plain), plain).edges, `${ROLE}|read|${BUCKET}`)).toMatchObject({ logged: false, sources: [] });
    const withData = manorLike([cloudtrail('aws_cloudtrail.main', { dataSelectors: [selector({ type: 'S3', readWrite: 'ReadOnly' })] })]);
    expect(byKey(analyzeDetection(graphOf(withData), withData).edges, `${ROLE}|read|${BUCKET}`)).toMatchObject({
      logged: true,
      sources: ['cloudtrail-data'],
      reason: 'covered',
    });
  });

  it('a flow log on the VPC makes the network step true; without one it is false', () => {
    const flow = logging('aws_flow_log.f', 'flow-log', { logging: { kind: 'flow-log', scope: { vpc: 'aws_vpc.main' }, traffic: 'ALL' } });
    const resources = manorLike([flow]);
    expect(byKey(analyzeDetection(graphOf(resources), resources).edges, `internet|network|${WEB}`)).toMatchObject({ logged: true, sources: ['vpc-flow'] });
  });

  it('a row that proves false only never gives true: a Lambda function URL with a Lambda selector is null', () => {
    const resources: NormalizedResource[] = [
      res('aws_lambda_function_url.u', 'entry', 'lambda-url', { fromInternet: fromInternet('invoke'), relationships: [rel('aws_lambda_function.fn', 'invoke')] }),
      res('aws_lambda_function.fn', 'compute', 'lambda', { relationships: [rel('aws_s3_bucket.b', 'read')], detection: { region: 'us-east-1', resourceName: 'fn' } }),
      res('aws_s3_bucket.b', 'data', 's3', { sensitivity: 0.9, detection: { region: 'us-east-1', resourceName: 'b' } }),
    ];
    const withoutSelector = [...resources, cloudtrail()];
    expect(byKey(analyzeDetection(graphOf(withoutSelector), withoutSelector).edges, 'internet|invoke|entry:aws_lambda_function_url.u')).toMatchObject({ logged: false });
    const withSelector = [...resources, cloudtrail('aws_cloudtrail.main', { dataSelectors: [selector({ type: 'Lambda' })] })];
    expect(byKey(analyzeDetection(graphOf(withSelector), withSelector).edges, 'internet|invoke|entry:aws_lambda_function_url.u')).toMatchObject({
      logged: null,
      reason: 'unverified-mapping',
    });
  });

  it('GuardDuty fills alerts and never changes `logged`; Bedrock invocation logging changes nothing', () => {
    const base = manorLike([cloudtrail()]);
    const detector = logging('aws_guardduty_detector.d', 'guardduty', { logging: { kind: 'guardduty', enabled: true } });
    const bedrock = logging('aws_bedrock_model_invocation_logging_configuration.b', 'bedrock-invocation', { logging: { kind: 'bedrock-invocation', enabled: true } });
    const a = analyzeDetection(graphOf(base), base);
    const b = analyzeDetection(graphOf([...base, detector, bedrock]), [...base, detector, bedrock]);
    expect(b.edges.map((e) => [e.key, e.logged])).toEqual(a.edges.map((e) => [e.key, e.logged]));
    expect(byKey(b.edges, `${WEB}|runs-as|${ROLE}`).alerts).toEqual(['UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration']);
    expect(byKey(a.edges, `${WEB}|runs-as|${ROLE}`).alerts).toEqual([]);
  });

  it('is deterministic under a reversed resource order', () => {
    const resources = manorLike([cloudtrail(), cloudtrail('aws_cloudtrail.second', { multiRegion: true })]);
    const forward = analyzeDetection(graphOf(resources), resources);
    const reversed = [...resources].reverse();
    expect(analyzeDetection(graphOf(reversed), reversed).edges).toEqual(forward.edges);
  });
});

describe('scan() with and without detection', () => {
  const resources = manorLike([cloudtrail()]);
  it('detection: false leaves every `logged` null and `detection` empty', () => {
    const result = scan({ resources, options: { kPathsPerJewel: 5, detection: false } });
    expect(result.graph.edges.every((e) => e.logged === null)).toBe(true);
    expect(result.detection).toEqual({ edges: [], paths: [] });
  });
  it('detection changes no path, choke point or fix set apart from `logged`', () => {
    const off = scan({ resources, options: { kPathsPerJewel: 5, detection: false } });
    const on = scan({ resources });
    const reset = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/"logged":(true|false)/g, '"logged":null')) as T;
    expect(reset(on.attackPaths)).toEqual(off.attackPaths);
    expect(on.chokePoints).toEqual(off.chokePoints);
    expect(on.minimalFixSet).toEqual(off.minimalFixSet);
    expect(on.entryPoints.map((e) => e.node)).toEqual(off.entryPoints.map((e) => e.node));
    expect(on.detection.edges.length).toBe(on.graph.edges.length);
    expect(on.detection.paths).toHaveLength(on.attackPaths.length);
  });
});
