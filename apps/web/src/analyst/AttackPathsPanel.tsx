import type { ScanSession } from './load';
import type { Selection } from './state';

export interface PlaceholderPanelProps {
  session: ScanSession;
  selection: Selection | null;
}

/** Placeholder: the attack-paths spec replaces the body. It shows no data. */
export function AttackPathsPanel({ session }: PlaceholderPanelProps) {
  return (
    <div data-testid="panel-attack-paths" data-source={session.label}>
      <h3 className="text-lg font-semibold">Attack paths</h3>
      <p className="mt-2 text-sm text-text-muted">
        Ranked routes from the internet to crown jewels will appear here. This panel is provided by the attack-paths spec and is not available yet.
      </p>
    </div>
  );
}
