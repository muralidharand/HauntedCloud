import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scan, networkEdge, readEdge, runsAsEdge, loadPlanScan, type AnalyzedScanResult, type NormalizedResource, type RequiredAccess } from '../../src/index';

export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;

export const housePlan = (house: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url)), 'utf8');

export function loadHouseScan(house: string, kPathsPerJewel?: number) {
  const r = loadPlanScan({ label: `${house}/plan.json`, plan: housePlan(house), ...(kPathsPerJewel === undefined ? {} : { kPathsPerJewel }) });
  if (!r.ok) throw new Error(`cannot load ${house}`);
  return r;
}

const FILE = 'test/chain.tf';
const at = (line: number, statement: string) => ({ file: FILE, line, statement });

export interface ChainOptions {
  /** Load balancers exposed to the internet (default: one, `front`). */
  doors?: string[];
  /** Extra exposed instance `lone` with its own role read (a second entry point and path). */
  extraDoor?: boolean;
  /** Does the instance run as the role? Default true. */
  runsAs?: boolean;
  /** Does the role read the bucket? Default true. */
  reads?: boolean;
  /** Instance not reached by the load balancer (backend detached). */
  detached?: boolean;
  /** Tag the bucket sensitive. Default true. */
  sensitive?: boolean;
}

/** internet -> lb(s) -> web -> role -> bucket, with switches for each link. */
export function chain(o: ChainOptions = {}): NormalizedResource[] {
  const doors = o.doors ?? ['front'];
  const out: NormalizedResource[] = doors.map((d, i) => ({
    address: `aws_lb.${d}`,
    type: 'entry',
    subtype: 'aws_lb',
    name: d,
    source: { file: FILE, line: 1 + i * 10 },
    exposure: 1,
    fromInternet: [{ kind: 'network', evidence: at(3 + i * 10, 'internal = false') }],
    relationships: o.detached === true ? [] : [networkEdge('aws_instance.web', at(8 + i * 10, 'target = web'))],
  }));
  out.push(
    {
      address: 'aws_instance.web',
      type: 'compute',
      subtype: 'aws_instance',
      name: 'web',
      source: { file: FILE, line: 100 },
      relationships: o.runsAs === false ? [] : [runsAsEdge('aws_iam_role.web', at(103, 'iam_instance_profile = web'), 'v1')],
    },
    {
      address: 'aws_iam_role.web',
      type: 'identity',
      subtype: 'aws_iam_role',
      name: 'web',
      source: { file: FILE, line: 110 },
      relationships: o.reads === false ? [] : [readEdge('aws_s3_bucket.customers', at(116, 'Action = s3:GetObject'))],
    },
    {
      address: 'aws_s3_bucket.customers',
      type: 'data',
      subtype: 'aws_s3_bucket',
      name: 'customers',
      source: { file: FILE, line: 120 },
      sensitivity: o.sensitive === false ? 0 : 0.9,
    },
  );
  if (o.extraDoor === true) {
    out.push(
      {
        address: 'aws_instance.lone',
        type: 'compute',
        subtype: 'aws_instance',
        name: 'lone',
        source: { file: FILE, line: 200 },
        fromInternet: [{ kind: 'network', evidence: at(203, 'cidr = 0.0.0.0/0') }],
        relationships: [runsAsEdge('aws_iam_role.web', at(205, 'iam_instance_profile = web'), 'v1')],
      },
    );
  }
  return out;
}

export const scanChain = (o: ChainOptions = {}, requiredAccess: RequiredAccess[] = [], kPathsPerJewel?: number): AnalyzedScanResult =>
  scan({ resources: chain(o), requiredAccess, ...(kPathsPerJewel === undefined ? {} : { options: { kPathsPerJewel } }) });
