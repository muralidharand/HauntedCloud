/**
 * Concrete "probe" actions the linker passes to `allows()` to decide whether an edge exists.
 * The ONLY place probes are defined (see .kiro/steering/iac-parsing.md).
 *
 * Probes are concrete action names, not patterns. The bundled action list is never used here.
 */
import { valueAt, type RawResource } from '../types';

export interface ProbeContext {
  region: string;
  account: string;
}

export interface ReadProbe {
  /** Concrete actions; an edge exists when any probe is allowed (or unknown). */
  actions: readonly string[];
  /** Resources to test each action against, given the target's resolved ARN. */
  resourcesOf: (target: { arn: string; raw: RawResource }, ctx: ProbeContext) => string[];
  /** Extra condition on the target; when it returns false there is no probe and no edge. */
  applies?: (raw: RawResource) => boolean;
}

/** Placeholder database resource id used in `rds-db` ARNs (the plan does not know it). */
export const RDS_DBI_PLACEHOLDER = 'db-AAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Read probes by target subtype (see `type-map.ts`). */
export const READ_PROBES: Readonly<Record<string, ReadProbe>> = Object.freeze({
  s3: { actions: ['s3:GetObject'], resourcesOf: ({ arn }) => [`${arn}/*`] },
  dynamodb: { actions: ['dynamodb:GetItem'], resourcesOf: ({ arn }) => [arn] },
  'secrets-manager': { actions: ['secretsmanager:GetSecretValue'], resourcesOf: ({ arn }) => [arn] },
  'kms-key': { actions: ['kms:Decrypt'], resourcesOf: ({ arn }) => [arn] },
  /**
   * `rds-db:connect` grants access only when IAM database authentication is enabled.
   * Otherwise there is no direct read edge: the database is reached through the secret that holds its password.
   */
  rds: {
    actions: ['rds-db:connect'],
    applies: (raw) => valueAt(raw, 'iam_database_authentication_enabled') === true,
    resourcesOf: ({ raw }, ctx) => {
      const user = valueAt(raw, 'username');
      return [`arn:aws:rds-db:${ctx.region}:${ctx.account}:dbuser:${RDS_DBI_PLACEHOLDER}/${typeof user === 'string' ? user : 'USER'}`];
    },
  },
});

export const PASS_ROLE_ACTION = 'iam:PassRole';
export const ASSUME_ROLE_ACTION = 'sts:AssumeRole';

export interface CreateProbe {
  /** Action that lets an identity create a resource that runs as a passed role. */
  action: string;
  /** Resource the action is tested against (a placeholder name; patterns and `*` match it). */
  resourceOf: (ctx: ProbeContext) => string;
}

/** Service principal in a role's trust policy -> how an identity can create a resource for it. */
export const CREATE_PROBES: Readonly<Record<string, CreateProbe>> = Object.freeze({
  'lambda.amazonaws.com': {
    action: 'lambda:CreateFunction',
    resourceOf: ({ region, account }) => `arn:aws:lambda:${region}:${account}:function:placeholder`,
  },
  'ec2.amazonaws.com': {
    action: 'ec2:RunInstances',
    resourceOf: ({ region, account }) => `arn:aws:ec2:${region}:${account}:instance/i-00000000000000000`,
  },
  'ecs-tasks.amazonaws.com': {
    action: 'ecs:RunTask',
    resourceOf: ({ region, account }) => `arn:aws:ecs:${region}:${account}:task-definition/placeholder:1`,
  },
});

/** Invoke probes by target subtype. */
export const INVOKE_PROBES: Readonly<Record<string, { action: string }>> = Object.freeze({
  lambda: { action: 'lambda:InvokeFunction' },
  'bedrock-agent': { action: 'bedrock:InvokeAgent' },
});
