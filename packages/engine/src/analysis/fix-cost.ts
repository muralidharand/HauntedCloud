/**
 * Estimated fix cost of an edge or a step (.kiro/steering/security-rules.md, "Fix cost rubric").
 * The ONLY place that assigns a cost. FIX_RULES is the rubric table in code: one ordered list, the
 * FIRST matching rule wins. Each rule describes the FIX that removes the edge and why it has its
 * level on the 1 to 5 scale. A test keeps this list equal to the table in security-rules.md.
 *
 * Reads the finding ids `iam:admin-equivalent`, `net:admin-port-open:*`, `net:all-ports-open` and
 * `net:service-port-open` from graph/findings.ts (never from parsers/).
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { INTERNET_ID, compareStrings } from '../graph/ids';
import { IAM_ADMIN_EQUIVALENT, NET_ADMIN_PORT_PREFIX, NET_ALL_PORTS_OPEN, NET_SERVICE_PORT_OPEN } from '../graph/findings';
import type { Edge, EdgeKind, Node, SecurityGraph } from '../graph/model';

export interface FixCostContext {
  node(id: string): Node | undefined;
}

export type FixCostLevel = 1 | 2 | 3 | 4 | 5;

export interface FixRule {
  /** `FC-<n>`, the id used in security-rules.md. */
  readonly id: string;
  /** True when the rule applies to this edge. Rules are tried in list order. */
  readonly matches: (edge: Edge, ctx: FixCostContext) => boolean;
  /** The change that removes the edge, in plain text. */
  readonly fix: string;
  readonly cost: FixCostLevel;
  /** Why the fix has this level on the scale. */
  readonly reason: string;
}

/** What the estimate returns: the cost with the rule, the fix and the reason behind it. */
export interface FixEstimate {
  readonly cost: number;
  readonly rule: string;
  readonly fix: string;
  readonly reason: string;
}

export function makeFixCostContext(graph: SecurityGraph): FixCostContext {
  const nodes = new Map<string, Node>(graph.nodes.map((n) => [n.id, n]));
  return { node: (id) => nodes.get(id) };
}

const kindIn = (edge: Edge, kinds: readonly EdgeKind[]): boolean => kinds.includes(edge.kind);
const fromInternet = (edge: Edge): boolean => edge.from === INTERNET_ID;
const isAdminEquivalent = (node: Node | undefined): boolean => node?.type === 'identity' && node.findings.includes(IAM_ADMIN_EQUIVALENT);
const hasAdminOrAllPorts = (node: Node | undefined): boolean =>
  node !== undefined && node.findings.some((f) => f === NET_ALL_PORTS_OPEN || f.startsWith(NET_ADMIN_PORT_PREFIX));
const hasServicePort = (node: Node | undefined): boolean => node?.findings.includes(NET_SERVICE_PORT_OPEN) === true;

/** The rubric of security-rules.md, in order. FC-15 matches everything and must stay last. */
export const FIX_RULES: readonly FixRule[] = Object.freeze([
  {
    id: 'FC-1',
    matches: (e) => e.kind === 'runs-as',
    fix: 'Replace or detach the role (instance profile, task role, function role)',
    cost: 4,
    reason: 'Replaces an attachment; the workload needs another identity',
  },
  {
    id: 'FC-2',
    matches: (e) => e.kind === 'credential',
    fix: 'Remove the stored credential and use role-based authentication',
    cost: 4,
    reason: 'Replaces how a service authenticates; callers change',
  },
  {
    id: 'FC-3',
    matches: (e) => e.kind === 'assume' && fromInternet(e),
    fix: 'Pin the trust policy sub (or equivalent claim) to one repository or principal',
    cost: 1,
    reason: 'Narrows who may assume; legitimate callers keep working',
  },
  {
    id: 'FC-4',
    matches: (e) => e.kind === 'assume',
    fix: "Change the role-to-role trust policy or remove the caller's sts:AssumeRole",
    cost: 3,
    reason: 'Changes which identities may use the role; callers must be re-checked',
  },
  {
    id: 'FC-5',
    matches: (e, ctx) => kindIn(e, ['read', 'write', 'escalate', 'invoke']) && isAdminEquivalent(ctx.node(e.from)),
    fix: 'Restrict the admin-equivalent role',
    cost: 3,
    reason: 'Every use of the role must be re-checked; behaviour may change',
  },
  {
    id: 'FC-6',
    matches: (e) => e.kind === 'pass-role',
    fix: 'Scope iam:PassRole to one non-admin role (Resource or iam:PassedToService)',
    cost: 1,
    reason: 'Narrows a permission; intended behaviour unchanged',
  },
  {
    id: 'FC-7',
    matches: (e, ctx) => kindIn(e, ['read', 'write', 'escalate']) && ctx.node(e.from)?.type === 'identity',
    fix: 'Narrow the wildcard or scope the policy to the resource the identity needs',
    cost: 1,
    reason: 'Narrows a permission; intended behaviour unchanged',
  },
  {
    id: 'FC-8',
    matches: (e, ctx) => e.kind === 'invoke' && (ctx.node(e.from)?.type === 'identity' || ctx.node(e.from)?.type === 'ai'),
    fix: 'Scope the invoke permission to the intended target',
    cost: 1,
    reason: 'Narrows a permission; intended behaviour unchanged',
  },
  {
    id: 'FC-9',
    matches: (e, ctx) => ctx.node(e.from)?.type === 'entry' && (ctx.node(e.to)?.type === 'compute' || ctx.node(e.to)?.type === 'ai'),
    fix: 'Detach the backend from the entry (or take the entry down)',
    cost: 3,
    reason: 'Changes the intended exposure of the service',
  },
  {
    id: 'FC-10',
    matches: (e, ctx) => e.kind === 'network' && fromInternet(e) && hasAdminOrAllPorts(ctx.node(e.to)) && !hasServicePort(ctx.node(e.to)),
    fix: 'Restrict the source CIDR',
    cost: 1,
    reason: 'No legitimate public service uses those rules; behaviour unchanged',
  },
  {
    id: 'FC-11',
    matches: (e, ctx) => e.kind === 'network' && fromInternet(e) && hasServicePort(ctx.node(e.to)),
    fix: 'Make the service internal or restrict who may call it',
    cost: 3,
    reason: 'A public service stops being public; intended exposure changes',
  },
  {
    id: 'FC-12',
    matches: (e) => e.kind === 'read' && fromInternet(e),
    fix: 'Enable the public access block, or stop sharing',
    cost: 2,
    reason: 'Small change, but breaks a bucket that is meant to serve public content',
  },
  {
    id: 'FC-13',
    matches: (e) => kindIn(e, ['invoke', 'prompt']) && fromInternet(e),
    fix: 'Put authentication in front of the endpoint or chatbot',
    cost: 3,
    reason: 'Makes a public endpoint authenticated; clients must change',
  },
  {
    id: 'FC-14',
    matches: (e) => e.kind === 'network' && !fromInternet(e),
    fix: "Restrict the security group source to the caller's group",
    cost: 1,
    reason: 'Narrows a setting; intended behaviour unchanged',
  },
  {
    id: 'FC-15',
    matches: () => true,
    fix: 'Unknown fix shape',
    cost: 3,
    reason: 'Assume it changes intended behaviour; reported with the rule id so it can be reviewed',
  },
] satisfies readonly FixRule[]);

const isContext = (x: SecurityGraph | FixCostContext): x is FixCostContext => typeof (x as FixCostContext).node === 'function';

/** Cost of removing one edge: the first matching rule of the rubric. */
export function estimateFixCost(edge: Edge, graph: SecurityGraph | FixCostContext): FixEstimate {
  const ctx = isContext(graph) ? graph : makeFixCostContext(graph);
  const rule = FIX_RULES.find((r) => r.matches(edge, ctx)) as FixRule;
  return { cost: rule.cost, rule: rule.id, fix: rule.fix, reason: rule.reason };
}

/**
 * Cost of closing a Step (all parallel edges of one node pair): the MAX cost of its edges, because
 * closing the step means closing every edge. Ties on cost: the lowest rule id in code-unit order.
 */
export function stepFixCost(edges: readonly Edge[], ctx: FixCostContext): FixEstimate {
  let best: FixEstimate | undefined;
  for (const edge of edges) {
    const estimate = estimateFixCost(edge, ctx);
    if (best === undefined || estimate.cost > best.cost || (estimate.cost === best.cost && compareStrings(estimate.rule, best.rule) < 0)) best = estimate;
  }
  if (best === undefined) throw new Error('stepFixCost needs at least one edge');
  return best;
}
