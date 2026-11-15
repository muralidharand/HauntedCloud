/**
 * IAM statement shape (see .kiro/steering/iac-parsing.md, "IAM statements: patterns, never expanded").
 * Patterns stay exactly as written in the source; nothing is expanded.
 */
export type PolicyEffect = 'Allow' | 'Deny';

export interface PolicyPrincipal {
  type: 'AWS' | 'Service' | 'Federated' | '*';
  values: string[];
}

export interface PolicyCondition {
  operator: string;
  key: string;
  values: string[];
}

export interface PolicyStatement {
  sid?: string;
  effect: PolicyEffect;
  /** Patterns as written, sorted, de-duplicated. Holds the NotAction list when `notAction` is true. */
  actions: string[];
  notAction: boolean;
  /** Patterns as written, sorted, de-duplicated. Holds the NotResource list when `notResource` is true. */
  resources: string[];
  notResource: boolean;
  principals?: PolicyPrincipal[];
  notPrincipal: boolean;
  /** Sorted by operator, then key. */
  conditions: PolicyCondition[];
  source: { file: string; line: number };
  /** Where the statement sits in its document: the attribute that holds it and its position in `Statement`. Set by the mapper only. */
  origin?: { attribute: string; index: number };
}
