/**
 * Readable names for graph node ids in reports: the Terraform address (`aws_lambda_function.api`) instead of
 * `compute:aws_lambda_function.api`. `internet` stays as it is. Display only; keys and JSON keep node ids.
 * No Node-only APIs.
 */
export function nodeLabel(nodeId: string): string {
  const colon = nodeId.indexOf(':');
  return colon < 0 ? nodeId : nodeId.slice(colon + 1);
}

export const pathLabels = (nodes: readonly string[]): string[] => nodes.map(nodeLabel);
