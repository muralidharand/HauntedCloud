import { colors, NODE_TYPES, nodeTypeStyles } from './tokens';

/** Static key to the graph: node types (colour and shape), crown jewel, entry point, edge styles. */
export function Legend() {
  return (
    <details className="rounded-md border border-border bg-surface text-sm" data-testid="legend">
      <summary className="min-h-11 cursor-pointer select-none px-3 py-2.5">Legend</summary>
      <div className="grid gap-1 px-3 pb-3">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
          {NODE_TYPES.map((type) => (
            <li key={type} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ backgroundColor: nodeTypeStyles[type].fill }} />
              <span>{type}</span>
              <span className="text-text-muted">({nodeTypeStyles[type].shape})</span>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ backgroundColor: colors['crown-jewel'] }} />
          Crown jewel (gold fill)
        </p>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block size-3 rounded-sm border-2" style={{ borderColor: colors.critical }} />
          Entry point (red outline)
        </p>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block w-6 border-t-2 border-dashed" style={{ borderColor: colors['text-muted'] }} />
          Conditional edge (dashed)
        </p>
        <p className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block w-6 border-t-2" style={{ borderColor: colors['text-muted'] }} />
          Certain edge (solid)
        </p>
      </div>
    </details>
  );
}
