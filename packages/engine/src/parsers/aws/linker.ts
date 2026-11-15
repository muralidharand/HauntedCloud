/**
 * Linker: MapResult -> NormalizedResource[] with relationships and internet exposure.
 *
 * Looks at the whole resource set once. Knows AWS semantics, not file formats. Rules:
 * .kiro/specs/iac-parsers/requirements.md (Requirement 6) and .kiro/steering/iac-parsing.md.
 *
 *  - every relationship is built with the helpers in graph/edges (weights come from weights.ts only);
 *  - permission questions go through `allows()` with concrete probe actions (action-classes.ts) and
 *    the planned ARN (or a synthesized one, arn.ts): `allow` -> certain edge, `unknown` -> conditional
 *    edge, `deny` -> no edge;
 *  - exposure is declared only when it can be proven; an Unknown attribute adds `unknown:<attr>`;
 *  - the output is a pure function of the resource set (everything is sorted).
 *
 * Secret values never reach this module (the plan loader redacts them).
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import { assumeEdge } from '../../graph/edges/assume';
import { credentialEdge } from '../../graph/edges/credential';
import { invokeEdge } from '../../graph/edges/invoke';
import { networkEdge } from '../../graph/edges/network';
import { passRoleEdge } from '../../graph/edges/pass-role';
import { promptEdge } from '../../graph/edges/prompt';
import { readEdge } from '../../graph/edges/read';
import { writeEdge } from '../../graph/edges/write';
import { runsAsEdge } from '../../graph/edges/runs-as';
import type { EdgeOverrides } from '../../graph/edges/common';
import type { Evidence, InboundRelationship, NormalizedRelationship, NormalizedResource } from '../../graph/model';
import type { SourceError } from '../../graph/resource';
import type { ImdsMode } from '../../graph/weights';
import { awsManagedStatements, isAwsManagedArn } from '../iam/aws-managed';
import { allows } from '../iam/evaluate';
import { parsePolicyDocument } from '../iam/policy';
import { publicAssume, trustAdmits, trustedServicePrincipals } from '../iam/trust';
import type { PolicyStatement } from '../iam/types';
import { isUnknown, refsAt, refsUnder, valueAt, type MappedResource, type RawResource } from '../types';
import { ASSUME_ROLE_ACTION, CREATE_PROBES, INVOKE_PROBES, PASS_ROLE_ACTION, READ_PROBES, WRITE_PROBES, type ProbeContext } from './action-classes';
import { dbUserArn, exactArnWarnings, makeArnContext, regionOf, resolveArn, type ResolvedArn, type ResolvedResourceArn } from './arn';
import { portFindings, readIngress, type IngressRule, isPublicAcl, publicReadPolicy, routeBlock } from './exposure';
import { FACTS, unknownFact } from './facts';
import type { MapResult } from './mapper';
import { SourceRecorder, type EdgeSource, type EdgeSources, UNSOURCED_PREFIX } from './sources';

export interface LinkOptions {
  /** Account id for synthesized ARNs when the plan mentions several. */
  accountId?: string;
  /** Source id used in Diagnostics (default "linker"). */
  sourceId?: string;
}

export interface LinkResult {
  /** One NormalizedResource per node, sorted by address, with relationships and fromInternet filled in. */
  resources: NormalizedResource[];
  errors: SourceError[];
  /** Where each edge comes from (key `from|kind|to` by address; `internet` for inbound exposure). Side map, not part of the graph. */
  edgeSources: EdgeSources;
  /** Where each recorded finding comes from (key `address|finding`). */
  findingSources: EdgeSources;
}

type Confidence = 'certain' | 'conditional';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const strOf = (raw: RawResource, path: string): string | undefined => {
  const v = valueAt(raw, path);
  return typeof v === 'string' && v.length > 0 ? v : undefined;
};

const confidenceOverride = (c: Confidence): EdgeOverrides => (c === 'conditional' ? { confidence: 'conditional' } : {});

/** The same relationship without its target: a `fromInternet` entry points at the resource that declares it. */
const asInbound = (rel: NormalizedRelationship): InboundRelationship => {
  const inboundRel: InboundRelationship = { kind: rel.kind, evidence: rel.evidence };
  if (rel.technique !== undefined) inboundRel.technique = rel.technique;
  if (rel.weight !== undefined) inboundRel.weight = rel.weight;
  if (rel.confidence !== undefined) inboundRel.confidence = rel.confidence;
  if (rel.logged !== undefined) inboundRel.logged = rel.logged;
  return inboundRel;
};

interface Sourced {
  /** Display text for the policy that defines the statement (may say "attached by ..."). */
  owner: string;
  /** Address of the policy resource that holds the statement; absent for an AWS managed policy (not editable). */
  ownerAddress?: string;
  statement: PolicyStatement;
}

/** The attribute that holds a statement, or an `unsourced` marker when it cannot be traced to an editable resource. */
function sourceOfStatement(item: Sourced): EdgeSource {
  const origin = item.statement.origin;
  if (item.ownerAddress === undefined || origin === undefined) {
    return { address: item.ownerAddress ?? item.owner, attributePath: '', detail: `${UNSOURCED_PREFIX}${item.owner}` };
  }
  return { address: item.ownerAddress, attributePath: origin.attribute, statementIndex: origin.index };
}

/** A list for evidence text: the first few entries, then how many more (AWS managed policies list thousands of actions). */
const SHORT_LIST_MAX = 8;
function listShort(items: readonly string[]): string {
  return items.length <= SHORT_LIST_MAX ? items.join(', ') : `${items.slice(0, SHORT_LIST_MAX).join(', ')} (and ${items.length - SHORT_LIST_MAX} more)`;
}

function describeStatement(owner: string, s: PolicyStatement): string {
  const conditions = s.conditions.map((c) => `${c.operator} ${c.key}=${c.values.join('|')}`).join('; ');
  const actions = `${s.notAction ? 'NotAction ' : ''}${listShort(s.actions)}`;
  const resources = s.resources.length === 0 ? '(no resource)' : `${s.notResource ? 'NotResource ' : ''}${listShort(s.resources)}`;
  return `${owner}: ${s.effect} ${actions} on ${resources}${conditions === '' ? '' : ` if ${conditions}`}`;
}

interface Explained {
  result: 'allow' | 'unknown';
  owner: string;
  statement: PolicyStatement;
  text: string;
  /** Every Allow statement that matches (the one described above is the best of them); all of them must change to close the edge. */
  contributors: Sourced[];
}

/** Sources of all the statements behind the given explanations (empty entries are skipped). */
function contributorSources(items: ReadonlyArray<Explained | undefined>): EdgeSource[] {
  const out: EdgeSource[] = [];
  for (const item of items) if (item !== undefined) for (const c of item.contributors) out.push(sourceOfStatement(c));
  return out;
}

/** `allows` plus the statement that grants it (an unconditional one preferred). `undefined` on deny. */
function explain(set: readonly Sourced[], action: string, resource: string): Explained | undefined {
  const result = allows(set.map((x) => x.statement), action, resource);
  if (result === 'deny') return undefined;
  const candidates = set
    .filter((x) => x.statement.effect === 'Allow')
    .map((x) => ({ x, verdict: allows([x.statement], action, resource) }))
    .filter((c) => c.verdict !== 'deny')
    .map((c) => ({ ...c, text: describeStatement(c.x.owner, c.x.statement) }))
    .sort((a, b) => Number(b.verdict === 'allow') - Number(a.verdict === 'allow') || compareStrings(a.text, b.text));
  const first = candidates[0];
  if (first === undefined) return undefined;
  return { result, owner: first.x.owner, statement: first.x.statement, text: first.text, contributors: candidates.map((c) => c.x) };
}

/** The strongest of several explanations (allow beats unknown; ties by text). */
function strongest(items: ReadonlyArray<Explained | undefined>): Explained | undefined {
  const found = items.filter((x): x is Explained => x !== undefined);
  found.sort((a, b) => Number(b.result === 'allow') - Number(a.result === 'allow') || compareStrings(a.text, b.text));
  return found[0];
}

const confidenceOf = (e: Explained): Confidence => (e.result === 'allow' ? 'certain' : 'conditional');

/**
 * Probe action for an admin-equivalent identity: `Action: *` or `Action: iam:*` on Resource `*`. The literal string
 * `iam:*` is matched like any action: the pattern `*` and the pattern `iam:*` match it, a narrower pattern such as
 * `iam:Put*` does not, and a `NotAction` that excludes `iam:*` (PowerUserAccess) correctly does not grant it.
 * (The bare string `*` would wrongly match such a `NotAction` statement.)
 */
const ADMIN_PROBE_ACTIONS: readonly string[] = ['iam:*'];

// ---------------------------------------------------------------------------
// Linker
// ---------------------------------------------------------------------------

export function linkResources(mapped: MapResult, options: LinkOptions = {}): LinkResult {
  const sourceId = options.sourceId ?? 'linker';
  const errors: SourceError[] = [];
  const warned = new Set<string>();
  const warn = (message: string, raw?: RawResource): void => {
    if (warned.has(message)) return;
    warned.add(message);
    errors.push({ source: sourceId, message, ...(raw ? { file: raw.source.file, line: raw.source.line } : {}), severity: 'warning' });
  };

  const nodes = new Map<string, MappedResource>(mapped.nodes.map((n) => [n.raw.address, n]));
  const satellites = new Map<string, RawResource>(mapped.satellites.map((s) => [s.address, s]));
  const nodesOf = (awsType: string): MappedResource[] => mapped.nodes.filter((n) => n.raw.awsType === awsType);
  const satellitesOf = (awsType: string): RawResource[] => mapped.satellites.filter((s) => s.awsType === awsType);
  const nodeOfType = (address: string, awsType: string): MappedResource | undefined => {
    const n = nodes.get(address);
    return n !== undefined && n.raw.awsType === awsType ? n : undefined;
  };
  const satelliteOfType = (address: string, awsType: string): RawResource | undefined => {
    const s = satellites.get(address);
    return s !== undefined && s.awsType === awsType ? s : undefined;
  };

  const sourceLog = new SourceRecorder();
  const relationships = new Map<string, NormalizedRelationship[]>();
  const inbound = new Map<string, InboundRelationship[]>();
  const extraFindings = new Map<string, Set<string>>();

  const addRelationship = (from: string, rel: NormalizedRelationship): void => {
    if (!nodes.has(rel.to)) {
      warn(`${from}: ${rel.kind} target ${rel.to} is not a resource in the plan; relationship skipped`, nodes.get(from)?.raw);
      return;
    }
    const list = relationships.get(from) ?? [];
    list.push(rel);
    relationships.set(from, list);
  };
  const addInbound = (to: string, rel: InboundRelationship): void => {
    const list = inbound.get(to) ?? [];
    list.push(rel);
    inbound.set(to, list);
  };
  const addFinding = (address: string, finding: string): void => {
    const set = extraFindings.get(address) ?? new Set<string>();
    set.add(finding);
    extraFindings.set(address, set);
  };
  const evidence = (raw: RawResource, statement: string): Evidence => ({ file: raw.source.file, line: raw.source.line, statement });

  // ---- ARNs -------------------------------------------------------------
  const arnCtx = makeArnContext([...mapped.nodes.map((n) => n.statements), ...mapped.nodes.map((n) => n.trust)], { accountId: options.accountId }, sourceId);
  errors.push(...arnCtx.warnings);
  const arns = new Map<string, ResolvedArn>();
  for (const n of mapped.nodes) {
    const resolved = resolveArn(n.raw, arnCtx);
    if (resolved !== undefined) arns.set(n.raw.address, resolved);
  }
  const arnOrWarn = (address: string): string | undefined => {
    const arn = arns.get(address)?.arn;
    if (arn === undefined) {
      const raw = nodes.get(address)?.raw;
      warn(`cannot determine the ARN of ${address} (its name is not known at plan time), so permissions on it cannot be matched`, raw);
    }
    return arn;
  };
  const probeCtx = (raw: RawResource): ProbeContext => ({ region: regionOf(raw), account: arnCtx.account });

  // ---- Identity policies per role --------------------------------------
  const roles = nodesOf('aws_iam_role');
  const roleByArn = new Map<string, string>();
  for (const role of roles) {
    const arn = arns.get(role.raw.address)?.arn;
    if (arn !== undefined) roleByArn.set(arn, role.raw.address);
  }
  const roleByName = new Map<string, string>();
  for (const role of roles) {
    const name = strOf(role.raw, 'name');
    if (name !== undefined) roleByName.set(name, role.raw.address);
  }

  const policiesOf = new Map<string, Sourced[]>();
  for (const policy of nodesOf('aws_iam_role_policy')) {
    let roleAddress = refsAt(policy.raw, 'role').find((a) => nodeOfType(a, 'aws_iam_role') !== undefined);
    if (roleAddress === undefined) {
      const named = strOf(policy.raw, 'role');
      roleAddress = named === undefined ? undefined : (roleByName.get(named) ?? roleByArn.get(named));
    }
    if (roleAddress === undefined) {
      if (policy.statements.length > 0 || valueAt(policy.raw, 'role') !== undefined) {
        warn(`${policy.raw.address}: the role it belongs to is not a resource in the plan; its permissions were not attached to any identity`, policy.raw);
      }
      continue;
    }
    const list = policiesOf.get(roleAddress) ?? [];
    for (const statement of policy.statements) list.push({ owner: policy.raw.address, ownerAddress: policy.raw.address, statement });
    policiesOf.set(roleAddress, list);
  }

  // ---- Attached managed policies ----------------------------------------
  // `aws_iam_role_policy_attachment` / `aws_iam_user_policy_attachment` join a managed policy to the
  // statement set of the role or user. The policy is (1) a customer managed policy of the plan
  // (`aws_iam_policy`, by reference or by its ARN), or (2) an AWS managed policy named by ARN, resolved
  // through the bundled table (parsers/iam/aws-managed.ts). Anything else is unknown, never "no permissions":
  // a warning, and the finding `unknown:managed-policy` on the identity.
  const users = nodesOf('aws_iam_user');
  const identities = [...roles, ...users];
  const userByName = new Map<string, string>();
  for (const user of users) {
    const name = strOf(user.raw, 'name');
    if (name !== undefined) userByName.set(name, user.raw.address);
  }
  const customerPolicyByArn = new Map<string, string>();
  for (const policy of nodesOf('aws_iam_policy')) {
    const arn = arns.get(policy.raw.address)?.arn;
    if (arn !== undefined) customerPolicyByArn.set(arn, policy.raw.address);
  }
  for (const attachment of [...satellitesOf('aws_iam_role_policy_attachment'), ...satellitesOf('aws_iam_user_policy_attachment')]) {
    const forRole = attachment.awsType === 'aws_iam_role_policy_attachment';
    const attribute = forRole ? 'role' : 'user';
    let principal = refsAt(attachment, attribute).find((a) => nodeOfType(a, forRole ? 'aws_iam_role' : 'aws_iam_user') !== undefined);
    if (principal === undefined) {
      const named = strOf(attachment, attribute);
      principal = named === undefined ? undefined : forRole ? (roleByName.get(named) ?? roleByArn.get(named)) : userByName.get(named);
    }
    if (principal === undefined) {
      warn(`${attachment.address}: the ${attribute} it belongs to is not a resource in the plan; its permissions were not attached to any identity`, attachment);
      continue;
    }

    const literal = strOf(attachment, 'policy_arn');
    const customer = refsAt(attachment, 'policy_arn').find((a) => nodeOfType(a, 'aws_iam_policy') !== undefined) ?? (literal === undefined ? undefined : customerPolicyByArn.get(literal));
    let statements: PolicyStatement[] | undefined;
    let owner = '';
    let ownerAddress: string | undefined;
    if (customer !== undefined) {
      const policy = nodes.get(customer) as MappedResource;
      statements = policy.statements;
      owner = `${customer} (attached by ${attachment.address})`;
      ownerAddress = customer;
      if (policy.draft.findings?.includes(FACTS.UNKNOWN_POLICY)) addFinding(principal, FACTS.UNKNOWN_POLICY);
    } else if (literal !== undefined && isAwsManagedArn(literal)) {
      statements = awsManagedStatements(literal, attachment.source);
      owner = `${attachment.address} (${literal})`;
      if (statements === undefined) {
        warn(`${attachment.address}: the AWS managed policy ${literal} is not in the bundled table, so its permissions are not known and ${principal} may have permissions this scan cannot see`, attachment);
      }
    } else if (literal !== undefined) {
      warn(`${attachment.address}: policy_arn ${literal} is not a policy in the plan and not an AWS managed policy, so its permissions are not known and ${principal} may have permissions this scan cannot see`, attachment);
    } else {
      warn(`${attachment.address}: policy_arn is not known at plan time and has no reference to a policy in the plan, so ${principal} may have permissions this scan cannot see`, attachment);
    }
    if (statements === undefined) {
      addFinding(principal, unknownFact('managed-policy'));
      continue;
    }
    const list = policiesOf.get(principal) ?? [];
    for (const statement of statements) list.push(ownerAddress === undefined ? { owner, statement } : { owner, ownerAddress, statement });
    policiesOf.set(principal, list);
  }

  // ---- runs-as -----------------------------------------------------------
  /** Resolve an attribute that should point at a role: references first, then a literal ARN or name. */
  const roleFrom = (raw: RawResource, path: string): string | undefined => {
    const byRef = refsAt(raw, path).find((a) => nodeOfType(a, 'aws_iam_role') !== undefined);
    if (byRef !== undefined) return byRef;
    const value = valueAt(raw, path);
    if (typeof value === 'string' && value.length > 0) {
      const found = roleByArn.get(value) ?? roleByName.get(value);
      if (found === undefined) warn(`${raw.address}: ${path} "${value}" is not a role defined in the plan; runs-as relationship skipped`, raw);
      return found;
    }
    if (isUnknown(value)) warn(`${raw.address}: ${path} is not known at plan time and has no reference to a role in the plan; runs-as relationship skipped`, raw);
    return undefined;
  };

  for (const instance of nodesOf('aws_instance')) {
    const raw = instance.raw;
    let profileAddress = refsAt(raw, 'iam_instance_profile').find((a) => nodeOfType(a, 'aws_iam_instance_profile') !== undefined);
    if (profileAddress === undefined) {
      const name = strOf(raw, 'iam_instance_profile');
      if (name !== undefined) profileAddress = nodesOf('aws_iam_instance_profile').find((p) => strOf(p.raw, 'name') === name)?.raw.address;
    }
    if (profileAddress === undefined) continue;
    const profile = nodes.get(profileAddress) as MappedResource;
    const roleAddress = roleFrom(profile.raw, 'role');
    if (roleAddress === undefined) continue;
    const tokens = valueAt(raw, 'metadata_options.0.http_tokens');
    const imds: ImdsMode = tokens === 'optional' ? 'v1' : tokens === 'required' ? 'v2-required' : 'unknown';
    const note = imds === 'v1' ? 'IMDSv1 enabled (http_tokens = optional)' : imds === 'v2-required' ? 'IMDSv2 required' : 'IMDS mode not set';
    addRelationship(raw.address, runsAsEdge(roleAddress, evidence(raw, `iam_instance_profile ${profileAddress} has role ${roleAddress}; ${note}`), imds));
  }
  for (const fn of nodesOf('aws_lambda_function')) {
    const roleAddress = roleFrom(fn.raw, 'role');
    if (roleAddress !== undefined) addRelationship(fn.raw.address, runsAsEdge(roleAddress, evidence(fn.raw, `role references ${roleAddress}`)));
  }
  for (const agent of nodesOf('aws_bedrockagent_agent')) {
    const roleAddress = roleFrom(agent.raw, 'agent_resource_role_arn');
    if (roleAddress !== undefined) addRelationship(agent.raw.address, runsAsEdge(roleAddress, evidence(agent.raw, `agent_resource_role_arn references ${roleAddress}`)));
  }
  for (const service of nodesOf('aws_ecs_service')) {
    const definitionAddress = refsAt(service.raw, 'task_definition').find((a) => satelliteOfType(a, 'aws_ecs_task_definition') !== undefined);
    const definition = definitionAddress === undefined ? undefined : satellites.get(definitionAddress);
    if (definition === undefined) continue;
    const roleAddress = roleFrom(definition, 'task_role_arn');
    if (roleAddress !== undefined) {
      addRelationship(service.raw.address, runsAsEdge(roleAddress, evidence(service.raw, `task_definition ${definition.address} has task_role_arn ${roleAddress}`)));
    }
  }

  // ---- Identity permissions: read, invoke, pass-role, assume -------------
  for (const principal of identities) {
    const address = principal.raw.address;
    const set = policiesOf.get(address) ?? [];
    if (set.length === 0) continue;

    // admin-equivalent: `*` or `iam:*` on `*` with a certain verdict (security-rules.md, fix cost rubric).
    // Same allows() path as every other permission check; a conditional verdict never sets the finding.
    const adminProbe = strongest(ADMIN_PROBE_ACTIONS.map((action) => explain(set, action, '*')));
    if (adminProbe !== undefined && confidenceOf(adminProbe) === 'certain') addFinding(address, FACTS.IAM_ADMIN_EQUIVALENT);

    // read
    for (const target of mapped.nodes) {
      const probe = READ_PROBES[target.draft.subtype];
      if (probe === undefined || (probe.applies !== undefined && !probe.applies(target.raw))) continue;
      const arn = target.draft.subtype === 'rds' ? dbUserArn(target.raw, arnCtx).arn : arnOrWarn(target.raw.address);
      if (arn === undefined) continue;
      const ctx = probeCtx(target.raw);
      const probed = probe.actions.flatMap((action) => probe.resourcesOf({ arn, raw: target.raw }, ctx).map((resource) => explain(set, action, resource)));
      const best = strongest(probed);
      if (best === undefined) continue;
      addRelationship(
        address,
        readEdge(target.raw.address, { file: best.statement.source.file, line: best.statement.source.line, statement: best.text }, confidenceOverride(confidenceOf(best))),
      );
      sourceLog.edge(address, 'read', target.raw.address, contributorSources(probed));
    }

    // write (data stores and secrets; same rule as read, other probe actions)
    for (const target of mapped.nodes) {
      const probe = WRITE_PROBES[target.draft.subtype];
      if (probe === undefined) continue;
      const arn = arnOrWarn(target.raw.address);
      if (arn === undefined) continue;
      const probed = probe.actions.flatMap((action) => probe.resourcesOf({ arn, raw: target.raw }).map((resource) => explain(set, action, resource)));
      const best = strongest(probed);
      if (best === undefined) continue;
      addRelationship(
        address,
        writeEdge(target.raw.address, { file: best.statement.source.file, line: best.statement.source.line, statement: best.text }, confidenceOverride(confidenceOf(best))),
      );
      sourceLog.edge(address, 'write', target.raw.address, contributorSources(probed));
    }
    // invoke (Lambda functions and Bedrock agents)
    for (const target of mapped.nodes) {
      const probe = INVOKE_PROBES[target.draft.subtype];
      if (probe === undefined) continue;
      const arn = arnOrWarn(target.raw.address);
      if (arn === undefined) continue;
      const best = explain(set, probe.action, arn);
      if (best === undefined) continue;
      addRelationship(
        address,
        invokeEdge(target.raw.address, { file: best.statement.source.file, line: best.statement.source.line, statement: best.text }, confidenceOverride(confidenceOf(best))),
      );
      sourceLog.edge(address, 'invoke', target.raw.address, contributorSources([best]));
    }

    // pass-role and assume (towards other roles)
    for (const other of roles) {
      if (other.raw.address === address) continue;
      const otherArn = arns.get(other.raw.address)?.arn;
      if (otherArn === undefined) {
        warn(`cannot determine the ARN of ${other.raw.address} (its name is not known at plan time), so permissions on it cannot be matched`, other.raw);
        continue;
      }

      const passRole = explain(set, PASS_ROLE_ACTION, otherArn);
      if (passRole !== undefined) {
        const creates = trustedServicePrincipals(other.trust).flatMap((trusted) => {
          const probe = CREATE_PROBES[trusted.service];
          if (probe === undefined) return [];
          const created = explain(set, probe.action, probe.resourceOf(probeCtx(other.raw)));
          return created === undefined ? [] : [{ created, trusted }];
        });
        creates.sort(
          (a, b) =>
            Number(b.created.result === 'allow' && b.trusted.confidence === 'certain') - Number(a.created.result === 'allow' && a.trusted.confidence === 'certain') ||
            compareStrings(a.created.text, b.created.text),
        );
        const best = creates[0];
        if (best !== undefined) {
          sourceLog.edge(address, 'pass-role', other.raw.address, contributorSources([passRole]));
          const certain = passRole.result === 'allow' && best.created.result === 'allow' && best.trusted.confidence === 'certain';
          addRelationship(
            address,
            passRoleEdge(
              other.raw.address,
              {
                file: passRole.statement.source.file,
                line: passRole.statement.source.line,
                statement: `${passRole.text}; can create a resource for ${best.trusted.service} (${best.created.text}); ${other.raw.address} trusts ${best.trusted.service}`,
              },
              confidenceOverride(certain ? 'certain' : 'conditional'),
            ),
          );
        }
      }

      const assume = explain(set, ASSUME_ROLE_ACTION, otherArn);
      const roleArn = arns.get(address)?.arn;
      if (assume !== undefined && roleArn !== undefined) {
        const admitted = trustAdmits(other.trust, { kind: 'AWS', value: roleArn });
        if (admitted !== 'deny') {
          sourceLog.edge(address, 'assume', other.raw.address, contributorSources([assume]));
          const certain = assume.result === 'allow' && admitted === 'allow';
          addRelationship(
            address,
            assumeEdge(
              other.raw.address,
              {
                file: assume.statement.source.file,
                line: assume.statement.source.line,
                statement: `${assume.text}; trust policy of ${other.raw.address} ${admitted === 'allow' ? 'admits' : 'may admit'} ${address}`,
              },
              confidenceOverride(certain ? 'certain' : 'conditional'),
            ),
          );
        }
      }
    }
  }

  // ---- Entry points -------------------------------------------------------
  // Lambda function URLs.
  for (const url of nodesOf('aws_lambda_function_url')) {
    const raw = url.raw;
    let functionAddress = refsAt(raw, 'function_name').find((a) => nodeOfType(a, 'aws_lambda_function') !== undefined);
    if (functionAddress === undefined) {
      const name = strOf(raw, 'function_name');
      if (name !== undefined) functionAddress = nodesOf('aws_lambda_function').find((f) => strOf(f.raw, 'function_name') === name || arns.get(f.raw.address)?.arn === name)?.raw.address;
      else if (isUnknown(valueAt(raw, 'function_name'))) warn(`${raw.address}: function_name is not known at plan time and has no reference to a function in the plan; invoke relationship skipped`, raw);
    }
    if (functionAddress !== undefined) addRelationship(raw.address, invokeEdge(functionAddress, evidence(raw, `function_name references ${functionAddress}`)));
    const auth = valueAt(raw, 'authorization_type');
    if (auth === 'NONE') {
      sourceLog.edge('internet', 'invoke', raw.address, [{ address: raw.address, attributePath: 'authorization_type' }]);
      addInbound(raw.address, asInbound(invokeEdge(raw.address, evidence(raw, 'authorization_type = NONE (the function URL needs no authentication)'))));
    }
  }

  // API Gateway REST APIs: open methods and integrations.
  const methods = satellitesOf('aws_api_gateway_method');
  const integrations = satellitesOf('aws_api_gateway_integration');
  for (const api of nodesOf('aws_api_gateway_rest_api')) {
    const raw = api.raw;
    const open = methods
      .filter((m) => refsAt(m, 'rest_api_id').includes(raw.address) && valueAt(m, 'authorization') === 'NONE')
      .filter((m) => {
        const authorizer = valueAt(m, 'authorizer_id');
        return authorizer === undefined || authorizer === null;
      })
      .map((m) => m.address)
      .sort(compareStrings);
    if (open.length > 0) {
      sourceLog.edge('internet', 'invoke', raw.address, open.map((address): EdgeSource => ({ address, attributePath: 'authorization' })));
      addInbound(raw.address, asInbound(invokeEdge(raw.address, evidence(raw, `${open.join(', ')}: authorization = NONE and no authorizer (the method needs no authentication)`))));
    }
    for (const integration of integrations.filter((i) => refsAt(i, 'rest_api_id').includes(raw.address))) {
      const targets = refsAt(integration, 'uri');
      if (targets.length === 0 && isUnknown(valueAt(integration, 'uri'))) {
        warn(`${integration.address}: uri is not known at plan time and has no reference to a function or agent in the plan; relationship skipped`, integration);
      }
      for (const target of targets) {
        const type = nodes.get(target)?.raw.awsType;
        if (type === 'aws_bedrockagent_agent') {
          addRelationship(raw.address, promptEdge(target, evidence(raw, `${integration.address} uri references ${target} (the gateway passes caller input to the agent)`)));
        } else if (type === 'aws_lambda_function') {
          addRelationship(raw.address, invokeEdge(target, evidence(raw, `${integration.address} uri references ${target}`)));
        }
      }
    }
  }

  // OIDC and public trust policies.
  for (const role of roles) {
    const exposure = publicAssume(role.trust);
    if (!exposure.exposed) continue;
    sourceLog.edge(
      'internet',
      'assume',
      role.raw.address,
      (exposure.statements ?? []).map((statement): EdgeSource => {
        const origin = statement.origin;
        if (origin === undefined) return { address: role.raw.address, attributePath: '', detail: `${UNSOURCED_PREFIX}${role.raw.address} trust` };
        const sub = statement.conditions.find((c) => c.key.endsWith(':sub'));
        return {
          address: role.raw.address,
          attributePath: origin.attribute,
          statementIndex: origin.index,
          ...(sub === undefined ? {} : { detail: `${sub.operator}:${sub.key}` }),
        };
      }),
    );
    addInbound(
      role.raw.address,
      asInbound(
        assumeEdge(
          role.raw.address,
          { file: exposure.source?.file ?? role.raw.source.file, line: exposure.source?.line ?? role.raw.source.line, statement: `trust policy: ${exposure.evidence}` },
          confidenceOverride(exposure.confidence),
        ),
      ),
    );
  }

  // ---- Network ------------------------------------------------------------
  const securityGroups = (raw: RawResource, subtype: string): string[] => {
    const all =
      subtype === 'load-balancer'
        ? refsAt(raw, 'security_groups')
        : subtype === 'ecs-service'
          ? refsUnder(raw, 'network_configuration')
          : subtype === 'lambda'
            ? refsUnder(raw, 'vpc_config')
            : refsAt(raw, 'vpc_security_group_ids');
    return all.filter((a) => satelliteOfType(a, 'aws_security_group') !== undefined);
  };
  const ruleSatellites = mapped.satellites.filter((s) => s.awsType === 'aws_security_group_rule' || s.awsType === 'aws_vpc_security_group_ingress_rule');
  /** World-open rules of a security group: its inline ingress blocks plus standalone rule resources that point at it. */
  const ingressOf = (sgAddress: string) =>
    readIngress(satellites.get(sgAddress) as RawResource, ruleSatellites.filter((r) => refsAt(r, 'security_group_id').includes(sgAddress)));
  const admittedBy = (sgAddress: string): string[] => {
    const sg = satellites.get(sgAddress);
    return sg === undefined ? [] : refsUnder(sg, 'ingress').filter((a) => satelliteOfType(a, 'aws_security_group') !== undefined);
  };

  /** World-open rules over the given groups; records unknown CIDR findings on `node`. */
  const openRulesOf = (node: MappedResource, sgs: readonly string[]) => {
    const open: string[] = [];
    const rules: IngressRule[] = [];
    for (const address of sgs) {
      const ingress = ingressOf(address);
      if (ingress.unknown) addFinding(node.raw.address, unknownFact('security_group.ingress.cidr_blocks'));
      for (const rule of ingress.open) open.push(`${address} ${rule}`);
      rules.push(...ingress.rules);
    }
    return { open: open.sort(compareStrings), rules };
  };
  /** Port findings (net:admin-port-open:<port>, net:all-ports-open) go on the exposed node. They never change an edge. */
  const addPortFindings = (address: string, rules: readonly IngressRule[]): void => {
    for (const finding of portFindings(rules)) addFinding(address, finding);
  };

  /** Internet exposure through security groups (EC2 instances and load balancers). */
  const exposeThroughGroups = (node: MappedResource, certainty: Confidence, note: string): void => {
    const sgs = securityGroups(node.raw, node.draft.subtype);
    if (sgs.length === 0) {
      addFinding(node.raw.address, unknownFact(node.draft.subtype === 'load-balancer' ? 'security_groups' : 'vpc_security_group_ids'));
      return;
    }
    const { open, rules } = openRulesOf(node, sgs);
    if (open.length === 0) return;
    addPortFindings(node.raw.address, rules);
    sourceLog.edge('internet', 'network', node.raw.address, rules.map((r): EdgeSource => ({ address: r.source.address, attributePath: r.source.attributePath, detail: `cidr:${r.cidr}` })));
    addInbound(node.raw.address, asInbound(networkEdge(node.raw.address, evidence(node.raw, `${open.join('; ')}${note}`), confidenceOverride(certainty))));
  };

  for (const lb of nodesOf('aws_lb')) {
    const internal = valueAt(lb.raw, 'internal');
    if (internal === true || isUnknown(internal)) continue;
    exposeThroughGroups(lb, 'certain', '');
  }
  for (const instance of nodesOf('aws_instance')) {
    const publicIp = valueAt(instance.raw, 'associate_public_ip_address');
    if (publicIp === false || isUnknown(publicIp)) continue; // an Unknown public IP is already a finding from the mapper
    exposeThroughGroups(instance, publicIp === true ? 'certain' : 'conditional', publicIp === true ? '' : ' (reachable only if the subnet gives the instance a public IP)');
  }

  // Publicly accessible RDS instances: a `network` edge from the internet to the database.
  for (const db of mapped.nodes.filter((n) => n.draft.subtype === 'rds')) {
    const raw = db.raw;
    const publicly = valueAt(raw, 'publicly_accessible');
    if (publicly !== true && !isUnknown(publicly)) continue;
    if (isUnknown(publicly)) {
      // Unknown is never treated as safe: the edge exists but is conditional (the mapper already added unknown:publicly_accessible).
      addInbound(raw.address, asInbound(networkEdge(raw.address, evidence(raw, 'publicly_accessible is not known at plan time'), confidenceOverride('conditional'))));
      continue;
    }
    const sgs = securityGroups(raw, 'rds');
    const { open, rules } = openRulesOf(db, sgs);
    if (open.length > 0) {
      addPortFindings(raw.address, rules);
      addInbound(raw.address, asInbound(networkEdge(raw.address, evidence(raw, `publicly_accessible = true; ${open.join('; ')}`), confidenceOverride('certain'))));
    } else if (sgs.length > 0) {
      addInbound(
        raw.address,
        asInbound(networkEdge(raw.address, evidence(raw, `publicly_accessible = true, but no attached security group allows 0.0.0.0/0 or ::/0 (${sgs.join(', ')})`), confidenceOverride('conditional'))),
      );
    } else {
      addInbound(raw.address, asInbound(networkEdge(raw.address, evidence(raw, 'publicly_accessible = true (the security groups are not in the plan)'), confidenceOverride('certain'))));
    }
  }

  // Public S3 buckets: a `read` edge from the internet through a public ACL or a public bucket policy,
  // unless the bucket's public access block turns that route off.
  for (const bucket of mapped.nodes.filter((n) => n.draft.subtype === 's3')) {
    const raw = bucket.raw;
    const bucketName = strOf(raw, 'bucket');
    const belongs = (s: RawResource): boolean => {
      const byRef = refsAt(s, 'bucket');
      if (byRef.includes(raw.address)) return true;
      const named = strOf(s, 'bucket');
      return named !== undefined && (named === bucketName || named === raw.address);
    };
    const blocks = satellitesOf('aws_s3_bucket_public_access_block').filter(belongs);
    const routes: Array<{ text: string; confidence: Confidence; source: RawResource; file: string; line: number }> = [];
    const routeSources: EdgeSource[] = [];

    const aclSources = [raw, ...satellitesOf('aws_s3_bucket_acl').filter(belongs)];
    const aclBlock = routeBlock(blocks, 'acl');
    for (const source of aclSources) {
      const acl = valueAt(source, 'acl');
      if (isPublicAcl(acl) && !aclBlock.blocked) {
        routes.push({ text: `acl = ${String(acl)} (${source.address}) and no public access block turns off public ACLs`, confidence: 'certain', source, file: source.source.file, line: source.source.line });
        routeSources.push({ address: source.address, attributePath: 'acl' });
        for (const flag of aclBlock.unknownFlags) addFinding(raw.address, unknownFact(flag));
      }
    }

    const policyBlock = routeBlock(blocks, 'policy');
    const arn = arns.get(raw.address)?.arn;
    if (arn !== undefined && !policyBlock.blocked) {
      for (const policy of satellitesOf('aws_s3_bucket_policy').filter(belongs)) {
        const parsed = parsePolicyDocument(valueAt(policy, 'policy'), policy.source, sourceId);
        if (parsed.unknownPolicy) {
          routes.push({ text: `${policy.address}: policy is not known at plan time`, confidence: 'conditional', source: policy, file: policy.source.file, line: policy.source.line });
          addFinding(raw.address, FACTS.UNKNOWN_POLICY);
          continue;
        }
        const verdict = publicReadPolicy(parsed.statements, arn);
        if (verdict.result === 'none' || verdict.statement === undefined) continue;
        const s = verdict.statement;
        routes.push({
          text: `${policy.address}: Allow ${s.actions.join(', ')} to Principal * on ${s.resources.join(', ')}${s.conditions.length > 0 ? ' (has conditions)' : ''}`,
          confidence: verdict.result === 'public' ? 'certain' : 'conditional',
          source: policy,
          file: s.source.file,
          line: s.source.line,
        });
        routeSources.push({ address: policy.address, attributePath: 'policy' });
        for (const flag of policyBlock.unknownFlags) addFinding(raw.address, unknownFact(flag));
      }
    }
    if (routes.length === 0) continue;
    sourceLog.edge('internet', 'read', raw.address, routeSources);
    routes.sort((x, y) => Number(y.confidence === 'certain') - Number(x.confidence === 'certain') || compareStrings(x.text, y.text));
    const best = routes[0] as (typeof routes)[number];
    const certain = routes.some((r) => r.confidence === 'certain');
    addInbound(raw.address, asInbound(readEdge(raw.address, { file: best.file, line: best.line, statement: routes.map((r) => r.text).join('; ') }, confidenceOverride(certain ? 'certain' : 'conditional'))));
  }
  // Load balancer -> registered services (listener -> target group <- service).
  for (const listener of satellitesOf('aws_lb_listener')) {
    const lbAddress = refsAt(listener, 'load_balancer_arn').find((a) => nodeOfType(a, 'aws_lb') !== undefined);
    if (lbAddress === undefined) continue;
    const lb = nodes.get(lbAddress) as MappedResource;
    const groups = refsUnder(listener, 'default_action').filter((a) => satelliteOfType(a, 'aws_lb_target_group') !== undefined);
    for (const service of nodesOf('aws_ecs_service')) {
      const registered = groups.filter((g) => refsUnder(service.raw, 'load_balancer').includes(g));
      if (registered.length === 0) continue;
      const lbGroups = securityGroups(lb.raw, 'load-balancer');
      const serviceGroups = securityGroups(service.raw, 'ecs-service');
      let certainty: Confidence = 'conditional';
      let why = 'the service has no security group in the plan';
      if (serviceGroups.length > 0) {
        const viaGroup = serviceGroups.flatMap((sg) => admittedBy(sg).filter((a) => lbGroups.includes(a)).map((a) => `${sg} ingress allows ${a}`));
        const viaOpen = serviceGroups.filter((sg) => ingressOf(sg).open.length > 0).map((sg) => `${sg} ingress is open to the internet`);
        const proof = [...viaGroup, ...viaOpen].sort(compareStrings)[0];
        if (proof === undefined) continue; // the security groups block the load balancer
        certainty = 'certain';
        why = proof;
      }
      addRelationship(
        lb.raw.address,
        networkEdge(service.raw.address, evidence(lb.raw, `${listener.address} forwards to ${registered.sort(compareStrings)[0]}, which ${service.raw.address} registers with; ${why}`), confidenceOverride(certainty)),
      );
    }
  }

  // Security group to security group reachability (entry or compute -> compute or data).
  const sources = mapped.nodes.filter((n) => n.draft.type === 'entry' || n.draft.type === 'compute');
  const destinations = mapped.nodes.filter((n) => n.draft.type === 'compute' || n.draft.type === 'data');
  for (const from of sources) {
    const fromGroups = securityGroups(from.raw, from.draft.subtype);
    if (fromGroups.length === 0) continue;
    for (const to of destinations) {
      if (to.raw.address === from.raw.address) continue;
      for (const sg of securityGroups(to.raw, to.draft.subtype)) {
        const shared = admittedBy(sg).filter((a) => fromGroups.includes(a)).sort(compareStrings)[0];
        if (shared === undefined) continue;
        addRelationship(from.raw.address, networkEdge(to.raw.address, evidence(from.raw, `${sg} (used by ${to.raw.address}) ingress allows ${shared} (used by ${from.raw.address})`)));
        break;
      }
    }
  }

  // ---- Credentials: secret -> database it holds the password of -----------
  const versions = satellitesOf('aws_secretsmanager_secret_version');
  for (const db of nodesOf('aws_db_instance')) {
    const holders = new Map<string, string>(); // secret address -> why
    // (a) the database password references a secret version of that secret.
    for (const versionAddress of refsAt(db.raw, 'password')) {
      const version = versions.find((v) => v.address === versionAddress);
      if (version === undefined) continue;
      for (const secret of refsAt(version, 'secret_id')) {
        if (nodeOfType(secret, 'aws_secretsmanager_secret') !== undefined) holders.set(secret, `password references ${versionAddress} (a version of ${secret})`);
      }
    }
    // (b) and (c) a secret or secret version refers to the database (stored or managed credential).
    for (const version of versions) {
      if (!Object.values(version.refs).some((list) => list.includes(db.raw.address))) continue;
      for (const secret of refsAt(version, 'secret_id')) {
        if (nodeOfType(secret, 'aws_secretsmanager_secret') !== undefined) holders.set(secret, `${version.address} refers to ${db.raw.address}`);
      }
    }
    for (const secret of nodesOf('aws_secretsmanager_secret')) {
      if (Object.values(secret.raw.refs).some((list) => list.includes(db.raw.address))) holders.set(secret.raw.address, `${secret.raw.address} refers to ${db.raw.address}`);
    }
    for (const [secretAddress, why] of [...holders.entries()].sort((a, b) => compareStrings(a[0], b[0]))) {
      const secret = nodes.get(secretAddress) as MappedResource;
      // The secret value is never read or emitted.
      addRelationship(secretAddress, credentialEdge(db.raw.address, evidence(secret.raw, `${why}; the secret holds the database credential`)));
    }
  }

  // ---- Exact ARN warnings -------------------------------------------------
  const resolvedList: ResolvedResourceArn[] = [];
  for (const [address, resolved] of arns) resolvedList.push({ address, resolved });
  for (const db of nodesOf('aws_db_instance')) {
    if (valueAt(db.raw, 'iam_database_authentication_enabled') === true) resolvedList.push({ address: `${db.raw.address} (rds-db user)`, resolved: dbUserArn(db.raw, arnCtx) });
  }
  errors.push(...exactArnWarnings(resolvedList, nodesOf('aws_iam_role_policy').map((p) => ({ owner: p.raw.address, statements: p.statements })), sourceId));

  // ---- Assemble -----------------------------------------------------------
  const evidenceKey = (e: Evidence): string => `${e.file}\u0000${String(e.line).padStart(10, '0')}\u0000${e.statement}`;
  const better = (a: { confidence?: Confidence; evidence: Evidence }, b: { confidence?: Confidence; evidence: Evidence }): boolean => {
    const ca = a.confidence ?? 'certain';
    const cb = b.confidence ?? 'certain';
    if (ca !== cb) return ca === 'certain';
    return compareStrings(evidenceKey(a.evidence), evidenceKey(b.evidence)) < 0;
  };

  const resources: NormalizedResource[] = mapped.nodes.map((n) => {
    const address = n.raw.address;

    const byKey = new Map<string, NormalizedRelationship>();
    for (const rel of relationships.get(address) ?? []) {
      const key = `${rel.to}\u0000${rel.kind}`;
      const existing = byKey.get(key);
      if (existing === undefined || better(rel, existing)) byKey.set(key, rel);
    }
    const rels = [...byKey.values()].sort((a, b) => compareStrings(a.to, b.to) || compareStrings(a.kind, b.kind));

    const inboundByKind = new Map<string, InboundRelationship>();
    for (const rel of inbound.get(address) ?? []) {
      const existing = inboundByKind.get(rel.kind);
      if (existing === undefined || better(rel, existing)) inboundByKind.set(rel.kind, rel);
    }
    const fromInternet = [...inboundByKind.values()].sort((a, b) => compareStrings(a.kind, b.kind));

    const findings = [...new Set([...(n.draft.findings ?? []), ...(extraFindings.get(address) ?? [])])].sort(compareStrings);
    return { ...n.draft, findings, relationships: rels, fromInternet };
  });

  errors.sort(
    (a, b) =>
      compareStrings(a.file ?? '', b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.severity ?? 'error', b.severity ?? 'error') ||
      compareStrings(a.message, b.message),
  );
  return {
    resources: resources.sort((a, b) => compareStrings(a.address, b.address)),
    errors,
    edgeSources: sourceLog.build(),
    findingSources: new SourceRecorder().build(),
  };
}
