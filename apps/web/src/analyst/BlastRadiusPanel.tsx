'use client';

import { isLeak, type BlastResult } from './blast';
import type { ScanSession } from './load';
import type { Selection } from './state';
import { displayText } from './text';

interface BlastRadiusPanelProps {
  session: ScanSession;
  selection: Selection | null;
  /** The engine result for the selected node (see blast.ts), or null. */
  result: BlastResult | null;
  onSelect?: (selection: Selection) => void;
}

function Row({ label, testId, children }: { label: string; testId?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 py-1.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

/**
 * Blast radius of the selected node, from the engine (`blastRadius`, or `leakSimulation` for an identity,
 * a secret or a credential holder). Shows what the engine returned: the numbers, the reached nodes grouped
 * by hop distance, and for a leak subject whether the internet reaches it. All names are plain text.
 */
export function BlastRadiusPanel({ session, selection, result, onSelect }: BlastRadiusPanelProps) {
  if (!result) {
    return (
      <div data-testid="panel-blast-radius" data-source={session.label}>
        <h3 className="text-lg font-semibold">Blast radius</h3>
        <p className="mt-2 text-sm text-text-muted" data-testid="blast-hint">
          {selection?.kind === 'edge'
            ? 'Select a node to see what an attacker can reach from it. The blast radius is computed for nodes.'
            : 'Select a node in the graph, or pick one from the node list, to see everything an attacker can reach after compromising it.'}
        </p>
      </div>
    );
  }

  const names = new Map(session.result.graph.nodes.map((n) => [n.id, n.name]));
  const nameOf = (id: string): string => displayText(names.get(id) ?? id);
  const leak = isLeak(result);

  const byHop = new Map<number, typeof result.nodes>();
  for (const n of result.nodes) byHop.set(n.hops, [...(byHop.get(n.hops) ?? []), n]);

  return (
    <div data-testid="panel-blast-radius" data-source={session.label} data-start={result.start}>
      <h3 className="text-lg font-semibold">{leak ? 'If this credential leaks' : 'Blast radius'}</h3>
      <p className="mt-1 text-sm text-text-muted">
        From <span className="text-text">{nameOf(result.start)}</span> <span>({result.start})</span>
      </p>

      <dl className="mt-3 divide-y divide-border">
        <Row label="Nodes reached" testId="blast-reached-count">
          {result.nodes.length}
        </Row>
        <Row label="Crown jewels reached" testId="blast-jewel-count">
          {result.crownJewels.length}
        </Row>
        <Row label="Total sensitivity" testId="blast-sensitivity">
          {result.totalSensitivity}
        </Row>
        {leak ? (
          <>
            <Row label="Reachable from internet" testId="blast-internet">
              {result.reachableFromInternet ? `yes, ${result.internetHops} hops` : 'no'}
            </Row>
            <Row label="On attack paths" testId="blast-paths">
              {result.onAttackPaths.length > 0 ? result.onAttackPaths.join(', ') : 'none'}
            </Row>
          </>
        ) : null}
      </dl>

      {result.truncated ? <p className="mt-2 text-sm text-text-muted">More nodes are reachable beyond the hop limit.</p> : null}

      {result.crownJewels.length > 0 ? (
        <div className="mt-3">
          <h4 className="text-sm font-semibold">Crown jewels reached</h4>
          <ul className="mt-1 grid gap-1" data-testid="blast-jewels">
            {result.crownJewels.map((id) => (
              <li key={id} className="text-sm">
                {nameOf(id)} <span className="text-text-muted">({id})</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.nodes.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted" data-testid="blast-empty">
          Nothing is reachable from this node.
        </p>
      ) : (
        <div className="mt-3 grid gap-3">
          {[...byHop.entries()].map(([hops, nodes]) => (
            <section key={hops} aria-label={`Hop ${hops}`} data-testid={`blast-hop-${hops}`}>
              <h4 className="text-sm font-semibold">Hop {hops}</h4>
              <ul className="mt-1 grid gap-1">
                {nodes.map((n) => (
                  <li key={n.node}>
                    <button
                      type="button"
                      onClick={() => onSelect?.({ kind: 'node', id: n.node })}
                      className="min-h-11 w-full rounded-md border border-border px-3 py-1.5 text-left text-sm hover:border-accent"
                    >
                      {nameOf(n.node)} <span className="text-text-muted">({n.type}, sensitivity {n.sensitivity})</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
