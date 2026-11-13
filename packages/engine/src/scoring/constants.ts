/**
 * Constants of the risk score and of path ranking.
 * The ONLY place these values live. Must match .kiro/steering/risk-scoring.md.
 * No Node-only APIs.
 */

/** A conditional edge ranks as `weight + CONDITIONAL_PENALTY`. The stored weight never changes. */
export const CONDITIONAL_PENALTY = 1;

/** Exploitability of a conditional path is multiplied by this factor. */
export const CONDITIONAL_FACTOR = 0.8;

/** A vulnerability finding on a path node moves ease this fraction of the way to 1. Applied once, however many findings. */
export const VULN_RAISE = 0.5;

/** `net:admin-port-open:<port>` on the entry point. Applied once, however many ports. */
export const ADMIN_PORT_RAISE = 0.3;

/** `net:all-ports-open` on the entry point. Must stay >= ADMIN_PORT_RAISE (it implies every admin port). */
export const ALL_PORTS_RAISE = 0.4;

/** Largest edge weight (same limit as the weight check in graph-model.md). */
export const MAX_STEP_WEIGHT = 10;
