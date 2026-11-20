import type { StylesheetJson } from 'cytoscape';
import { BLAST_OPACITY, colors, decoyNodeStyle, REMOVED_EDGE_OPACITY, NODE_TYPES, nodeTypeStyles, UNLOGGED_EDGE_STYLE } from './tokens';

/**
 * Cytoscape stylesheet. Every colour comes from tokens.ts; nothing is hard-coded here.
 * Order matters: later rules override earlier ones.
 */
export function buildStylesheet(): StylesheetJson {
  return [
    {
      selector: 'node',
      style: {
        'background-color': colors['text-muted'],
        shape: 'ellipse',
        width: 30,
        height: 30,
        label: 'data(label)',
        color: colors.text,
        'font-size': 11,
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 4,
        'text-wrap': 'ellipsis',
        'text-max-width': '120px',
        'text-background-color': colors.background,
        'text-background-opacity': 0.8,
        'text-background-padding': '2px',
        'border-width': 0,
      },
    },
    ...NODE_TYPES.map((type) => ({
      selector: `node[type = "${type}"]`,
      style: {
        'background-color': nodeTypeStyles[type].fill,
        shape: nodeTypeStyles[type].shape,
      },
    })),
    { selector: 'node[type = "internet"]', style: { width: 44, height: 44 } },
    // Decoy: its own token and shape instead of the type's; the label also says "(decoy)". Never a crown jewel or entry point.
    { selector: 'node[?isDecoy]', style: { 'background-color': decoyNodeStyle.fill, shape: decoyNodeStyle.shape } },
    // Crown jewel: gold fill, the shape of its own type stays.
    { selector: 'node[?isJewel]', style: { 'background-color': colors['crown-jewel'] } },
    // Entry point: red outline.
    { selector: 'node[?isEntry]', style: { 'border-width': 3, 'border-color': colors.critical } },
    // Blast radius: reached nodes get a "blast" underlay whose opacity depends on the hop (1, 2, 3 or more).
    // The hop number is also in the label ("blastLabel", set by GraphView from the engine result).
    ...([1, 2, 3] as const).map((ring) => ({
      selector: `node.blast-${ring}`,
      style: {
        'underlay-color': colors.blast,
        'underlay-opacity': BLAST_OPACITY[ring],
        'underlay-padding': 9,
        'underlay-shape': 'ellipse',
        label: 'data(blastLabel)',
      },
    })),
    {
      selector: 'node:selected',
      style: {
        'underlay-color': colors.accent,
        'underlay-opacity': 0.5,
        'underlay-padding': 7,
        'underlay-shape': 'ellipse',
      },
    },
    {
      selector: 'edge',
      style: {
        'curve-style': 'bezier',
        width: 1.5,
        'line-color': colors['text-muted'],
        'line-opacity': 0.75,
        'line-style': 'solid',
        'target-arrow-shape': 'triangle',
        'target-arrow-color': colors['text-muted'],
        'arrow-scale': 1,
      },
    },
    // Conditional edges are dashed.
    { selector: 'edge[?conditional]', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4] } },
    // Steps that are not logged (from the engine's detection result) are dotted in the edge's own colour.
    { selector: 'edge[logged = "false"]', style: { 'line-style': UNLOGGED_EDGE_STYLE.lineStyle, width: UNLOGGED_EDGE_STYLE.width } },
    // Choke point edges (from the engine): a thicker line in its own colour; the detail panel says why in text.
    {
      selector: 'edge[?choke]',
      style: { width: 4, 'line-color': colors['choke-point'], 'target-arrow-color': colors['choke-point'], 'line-opacity': 1 },
    },
    // Edges removed by an approved fix: dashed and faded (the detail panel also says "removed" in text).
    { selector: 'edge.fix-removed', style: { 'line-style': 'dashed', 'line-dash-pattern': [3, 5], 'line-opacity': REMOVED_EDGE_OPACITY, 'target-arrow-shape': 'none' } },
    // Edge kind is shown on hover and on selection only.
    {
      selector: 'edge.hover, edge:selected',
      style: {
        'line-color': colors.accent,
        'target-arrow-color': colors.accent,
        'line-opacity': 1,
        width: 2.5,
        label: 'data(kind)',
        color: colors.text,
        'font-size': 11,
        'text-background-color': colors['surface-raised'],
        'text-background-opacity': 1,
        'text-background-padding': '3px',
        'text-rotation': 'autorotate',
        'z-index': 10,
      },
    },
  ] as unknown as StylesheetJson;
}
