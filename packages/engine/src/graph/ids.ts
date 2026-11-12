import { NODE_TYPES, type NodeType } from './model';

export const INTERNET_ID = 'internet';

/** Node id = `<type>:<address>`. Pure and deterministic. The internet node has a fixed id. */
export function nodeId(type: NodeType, address: string): string {
  return type === 'internet' ? INTERNET_ID : `${type}:${address}`;
}

/** Locale-independent code-unit comparison (never use localeCompare). */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when an address starts with `<nodeType>:`, which would be confused with a node id. */
export function looksLikeNodeId(address: string): boolean {
  return NODE_TYPES.some((t) => address.startsWith(`${t}:`));
}
