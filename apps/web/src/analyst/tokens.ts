/**
 * Colour tokens and node type styles for the analyst view.
 * Single code definition of the tables in .kiro/steering/game-design.md ("Color tokens" and
 * "Node type styles"); a test keeps the two equal. Tailwind (tailwind.config.ts) and the
 * Cytoscape stylesheet both read this module, so no component hard-codes a colour.
 */
export const colors = {
  background: '#0B0A10',
  surface: '#15131D',
  'surface-raised': '#1E1B29',
  border: '#2A2635',
  text: '#ECE9F3',
  'text-muted': '#9A94A8',
  accent: '#A855F7',
  'accent-hover': '#C084FC',
  critical: '#EF4444',
  'crown-jewel': '#F59E0B',
  blast: '#F87171',
  'choke-point': '#FB923C',
} as const;

/**
 * Underlay opacity of a reached node by hop distance (hop 3 or more uses key 3). The hop number is also
 * written as text, so opacity is never the only carrier. Equal to the line below the colour table in game-design.md.
 */
export const BLAST_OPACITY = { 1: 0.75, 2: 0.5, 3: 0.3 } as const;
/** Opacity of an edge an approved fix removes (it is also dashed, and its detail panel says "removed"). Equal to the line in game-design.md. */
export const REMOVED_EDGE_OPACITY = 0.35;

/** Edge style of a step that is not logged (detection coverage): dotted, 3 px, in the edge's own colour. Equal to the line in game-design.md. */
export const UNLOGGED_EDGE_STYLE = { lineStyle: 'dotted', width: 3 } as const;
export type ColorToken = keyof typeof colors;

export const NODE_TYPES = ['internet', 'entry', 'compute', 'identity', 'policy', 'data', 'secret', 'ai', 'logging'] as const;
export type NodeTypeName = (typeof NODE_TYPES)[number];

export const nodeTypeStyles: Record<NodeTypeName, { token: string; fill: string; shape: string }> = {
  internet: { token: 'node-internet', fill: '#E2E8F0', shape: 'star' },
  entry: { token: 'node-entry', fill: '#22D3EE', shape: 'diamond' },
  compute: { token: 'node-compute', fill: '#60A5FA', shape: 'round-rectangle' },
  identity: { token: 'node-identity', fill: '#F472B6', shape: 'ellipse' },
  policy: { token: 'node-policy', fill: '#94A3B8', shape: 'tag' },
  data: { token: 'node-data', fill: '#4ADE80', shape: 'barrel' },
  secret: { token: 'node-secret', fill: '#C4B5FD', shape: 'round-hexagon' },
  ai: { token: 'node-ai', fill: '#5EEAD4', shape: 'round-pentagon' },
  logging: { token: 'node-logging', fill: '#A8A29E', shape: 'rhomboid' },
};

/**
 * Style of a decoy node (`decoy: true`), used instead of its type fill (lantern-traps). Equal to the "Decoy node style"
 * table in game-design.md; the node also carries the text `decoy` in its label, so colour and shape are never the only carrier.
 */
export const decoyNodeStyle = { token: 'node-decoy', fill: '#FDBA74', shape: 'round-octagon' } as const;

/** Tailwind `theme.extend.colors`: the colour tokens plus one `node-<type>` token per node type and the decoy token. */
export function tailwindColors(): Record<string, string> {
  const out: Record<string, string> = { ...colors };
  for (const style of Object.values(nodeTypeStyles)) out[style.token] = style.fill;
  out[decoyNodeStyle.token] = decoyNodeStyle.fill;
  return out;
}
