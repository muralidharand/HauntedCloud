/**
 * VPC flow log verdict for a `network` edge (.kiro/steering/detection-coverage.md, `network` row).
 * No flow log in the plan is complete for the kind: `false`. A scope the plan cannot place (an
 * interface, Unknown) or a node whose placement is unknown gives `null`. A successful connection
 * is accepted traffic, so `ACCEPT` and `ALL` record it and `REJECT` does not.
 * No Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import { combine, type Verdict } from './cloudtrail';
import type { FlowLogFacts, ResourceFacts } from './facts-types';

export interface FlowLog {
  address: string;
  facts: FlowLogFacts;
}

const yes: Verdict = { logged: true, reason: 'covered' };
const no = (reason: Verdict['reason']): Verdict => ({ logged: false, reason });
const unknown = (reason: Verdict['reason']): Verdict => ({ logged: null, reason });

function one(flow: FlowLogFacts, network: { vpc?: string | undefined; subnets: string[] }): Verdict {
  if (flow.scope === 'unknown' || flow.scope === 'interface' || flow.traffic === 'unknown') return unknown('unknown-config');
  let covered: boolean | null;
  if ('vpc' in flow.scope) {
    covered = network.vpc === undefined ? null : network.vpc === flow.scope.vpc;
  } else {
    const subnet = flow.scope.subnet;
    // A node in several subnets is covered only when every subnet is; one subnet leaves the others quiet.
    covered = network.subnets.every((s) => s === subnet) ? true : network.subnets.includes(subnet) ? null : false;
  }
  if (covered === null) return unknown('unknown-config');
  if (!covered) return no('scope-mismatch');
  return flow.traffic === 'REJECT' ? no('scope-mismatch') : yes;
}

/** `vpc-flow`: is traffic into the node recorded? `network` is the node's placement fact. */
export function flowLogVerdict(flows: readonly FlowLog[], network: ResourceFacts['network']): Verdict {
  if (flows.length === 0) return no('no-source');
  if (network === undefined || network === 'unknown') return unknown('unknown-config');
  const sorted = [...flows].sort((a, b) => compareStrings(a.address, b.address));
  return combine(sorted.map((f) => one(f.facts, network)));
}
