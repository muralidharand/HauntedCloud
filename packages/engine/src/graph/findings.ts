/**
 * Finding ids that both the AWS parsers (which write them) and the analyses (which read them) use.
 * The ONLY place they are defined; `parsers/aws/facts.ts` re-exports them. Keeping them in `graph/`
 * lets `analysis/` read them without importing `parsers/`.
 * Values and meaning: .kiro/steering/risk-scoring.md ("World-open port findings") and
 * .kiro/steering/security-rules.md ("Fix cost rubric").
 */

/** Identity whose policies allow `*` or `iam:*` on `*` with a certain verdict (admin-equivalent). */
export const IAM_ADMIN_EQUIVALENT = 'iam:admin-equivalent';

/** A world-open rule is open for protocol -1 or the full 0 to 65535 range. */
export const NET_ALL_PORTS_OPEN = 'net:all-ports-open';

/** Prefix of `net:admin-port-open:<port>`. */
export const NET_ADMIN_PORT_PREFIX = 'net:admin-port-open:';

/** A world-open tcp/udp rule covers at least one port that is not an admin port (a public service). */
export const NET_SERVICE_PORT_OPEN = 'net:service-port-open';
