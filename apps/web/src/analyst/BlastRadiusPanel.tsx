import type { PlaceholderPanelProps } from './AttackPathsPanel';

/** Placeholder: the blast-radius spec replaces the body. It shows no data. */
export function BlastRadiusPanel({ session }: PlaceholderPanelProps) {
  return (
    <div data-testid="panel-blast-radius" data-source={session.label}>
      <h3 className="text-lg font-semibold">Blast radius</h3>
      <p className="mt-2 text-sm text-text-muted">
        Everything reachable after one node is compromised will appear here. This panel is provided by the blast-radius spec and is not available yet.
      </p>
    </div>
  );
}
