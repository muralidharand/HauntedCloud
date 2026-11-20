/**
 * Registry of fix generators and the list of cost rules that have no generator (guidance only).
 * Every rule in `FIX_RULES` is answered by a generator or is in `GUIDANCE_RULES`; a test checks it
 * (and checks both against the table in .kiro/steering/remediation.md).
 */
import { apigwMethodAuthIam } from './apigw-method-auth-iam';
import { iamScopePassrole } from './iam-scope-passrole';
import { imdsv2Required } from './imdsv2-required';
import { lambdaUrlAuthIam } from './lambda-url-auth-iam';
import { iamScopeWildcard } from './iam-scope-wildcard';
import { oidcPinSub } from './oidc-pin-sub';
import { s3PublicAccessBlock } from './s3-public-access-block';
import { sgRestrictCidr } from './sg-restrict-cidr';
import type { FixGenerator, GeneratorDescriptor } from './types';

/** Registry order is dispatch order. */
export const GENERATORS: readonly FixGenerator[] = [iamScopeWildcard, iamScopePassrole, oidcPinSub, sgRestrictCidr, s3PublicAccessBlock, lambdaUrlAuthIam, apigwMethodAuthIam, imdsv2Required];

const descriptor = (g: FixGenerator): GeneratorDescriptor => ({
  id: g.id,
  rules: g.rules,
  resourceTypes: g.resourceTypes,
  parameters: g.parameters,
  hardening: g.hardening,
  category: g.category,
  change: g.change,
});

/** Public descriptors (no functions). */
export const FIX_GENERATORS: readonly GeneratorDescriptor[] = GENERATORS.map(descriptor);

/** Cost rules answered by text only: the step is a residual step (remediation.md). */
export const GUIDANCE_RULES: readonly string[] = ['FC-1', 'FC-2', 'FC-4', 'FC-9', 'FC-14', 'FC-15'];

export type { FixGenerator, GeneratorDescriptor, GeneratorDraft, GeneratorInput, GeneratorResult, BuiltFix } from './types';
