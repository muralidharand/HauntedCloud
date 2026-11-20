/** The Terraform address of a node id (`type:address` gives `address`). Pure; no Node-only APIs. */
export function addressOfNode(id: string): string {
  const colon = id.indexOf(':');
  return colon < 0 ? id : id.slice(colon + 1);
}
