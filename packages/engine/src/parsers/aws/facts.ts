/**
 * Finding ids the mapper and linker attach to nodes as plain strings.
 * The ONLY place they are defined; rules specs read them from here.
 * Format: "<domain>:<fact>" in lower-case kebab-case.
 */
export const FACTS = Object.freeze({
  /** EC2 instance allows IMDSv1 (metadata_options.http_tokens = "optional"). */
  EC2_IMDSV1: 'ec2:imdsv1',
  /** EC2 instance gets a public IP address. */
  EC2_PUBLIC_IP: 'ec2:public-ip',
  /** Load balancer is internet facing (internal = false). */
  LB_INTERNET_FACING: 'lb:internet-facing',
  /** Lambda function URL without authentication (authorization_type = NONE). */
  LAMBDA_URL_AUTH_NONE: 'lambda:url-auth-none',
  /** API Gateway method without authorization (authorization = NONE and no authorizer). */
  APIGW_METHOD_NO_AUTH: 'apigw:method-no-auth',
  /** RDS instance is publicly accessible. */
  RDS_PUBLICLY_ACCESSIBLE: 'rds:publicly-accessible',
  /** RDS storage is not encrypted. */
  RDS_UNENCRYPTED: 'rds:unencrypted',
  /** RDS manages its master password in a secret that Terraform does not declare. */
  RDS_MANAGED_MASTER_SECRET: 'rds:managed-master-secret',
  /** S3 bucket has a public ACL. */
  S3_PUBLIC_ACL: 's3:public-acl',
  /** S3 bucket has no public access block. */
  S3_NO_PUBLIC_ACCESS_BLOCK: 's3:no-public-access-block',
  /** A policy attribute is not known at plan time, so no statements were derived. */
  UNKNOWN_POLICY: 'unknown:policy',
} as const);

/** Admin and database ports whose world-open exposure raises exploitability (.kiro/steering/risk-scoring.md). */
export const ADMIN_PORTS: readonly number[] = Object.freeze([22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200]);
/** Security group rule open to the internet for protocol -1 or the full 0 to 65535 range. */
export const NET_ALL_PORTS_OPEN = 'net:all-ports-open';
/** 
et:admin-port-open:<port>: a world-open rule covers this admin or database port. */
export function adminPortFact(port: number): string {
  return `net:admin-port-open:${port}`;
}
export type FactId = (typeof FACTS)[keyof typeof FACTS];

/** `unknown:<attribute>`: a security-relevant attribute could not be resolved and is NOT assumed safe. */
export function unknownFact(attribute: string): string {
  return `unknown:${attribute}`;
}

export const FACT_IDS: readonly string[] = Object.freeze(Object.values(FACTS));

export function isFactId(value: string): boolean {
  return FACT_IDS.includes(value) || /^unknown:[A-Za-z0-9_.-]+$/.test(value);
}
