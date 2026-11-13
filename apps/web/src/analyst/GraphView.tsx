'use client';

import type { Core } from 'cytoscape';
import { useEffect, useId, useRef, useState } from 'react';
import { buildElements } from './graph-elements';
import { buildStylesheet } from './graph-style';
import { Legend } from './Legend';
import type { ScanSession } from './load';
import type { Selection } from './state';

interface GraphViewProps {
  session: ScanSession;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  onClear: () => void;
}

declare global {
  interface Window {
    /** Present only in builds made with NEXT_PUBLIC_E2E=1 (Playwright). */
    __hcTest?: {
      nodeIds: () => string[];
      renderedPosition: (nodeId: string) => { x: number; y: number } | null;
    };
  }
}

const BUTTON =
  'min-h-11 min-w-11 rounded-md border border-border bg-surface px-3 text-sm hover:border-accent';

export function GraphView({ session, selection, onSelect, onClear }: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const summaryId = useId();
  const [ready, setReady] = useState(false);
  const [drawn, setDrawn] = useState({ nodes: 0, edges: 0 });
  const [failed, setFailed] = useState(false);

  // Latest callbacks, so the Cytoscape instance is created once.
  const onSelectRef = useRef(onSelect);
  const onClearRef = useRef(onClear);
  useEffect(() => {
    onSelectRef.current = onSelect;
    onClearRef.current = onClear;
  });

  // Create the Cytoscape instance once (it needs the DOM, so it is imported on the client).
  useEffect(() => {
    let cancelled = false;
    let cy: Core | null = null;
    void import('cytoscape')
      .then(({ default: cytoscape }) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        cy = cytoscape({
          container,
          elements: [],
          style: buildStylesheet(),
          minZoom: 0.1,
          maxZoom: 3,
        });
        cy.on('tap', 'node', (event) => onSelectRef.current({ kind: 'node', id: event.target.id() as string }));
        cy.on('tap', 'edge', (event) => onSelectRef.current({ kind: 'edge', id: event.target.id() as string }));
        cy.on('tap', (event) => {
          if (event.target === cy) onClearRef.current();
        });
        cy.on('mouseover', 'edge', (event) => event.target.addClass('hover'));
        cy.on('mouseout', 'edge', (event) => event.target.removeClass('hover'));
        cyRef.current = cy;
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      cy?.destroy();
      cyRef.current = null;
      setReady(false);
    };
  }, []);

  // Test hook: compiled in only when the build sets NEXT_PUBLIC_E2E=1.
  useEffect(() => {
    // The whole block sits under a build-time constant, so a normal build contains none of it.
    if (process.env.NEXT_PUBLIC_E2E === '1' && ready) {
      window.__hcTest = {
        nodeIds: () => cyRef.current?.nodes().map((n) => n.id()) ?? [],
        renderedPosition: (nodeId) => {
          const cy = cyRef.current;
          const container = containerRef.current;
          if (!cy || !container) return null;
          const node = cy.getElementById(nodeId);
          if (node.empty()) return null;
          const box = container.getBoundingClientRect();
          const p = node.renderedPosition();
          return { x: box.left + p.x, y: box.top + p.y };
        },
      };
      return () => {
        delete window.__hcTest;
      };
    }
  }, [ready]);

  // Replace the elements and lay them out whenever the session changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!ready || !cy) return;
    const { nodes, edges, maxRing } = buildElements(session);
    cy.batch(() => {
      cy.elements().remove();
      cy.add([...nodes, ...edges]);
    });
    cy.layout({
      name: 'concentric',
      // Higher value = closer to the centre, so `internet` (ring 0) is in the middle.
      concentric: (node) => maxRing + 1 - (node.data('ring') as number),
      levelWidth: () => 0.5,
      minNodeSpacing: 40,
      avoidOverlap: true,
      animate: false,
      fit: true,
      padding: 40,
    }).run();
    setDrawn({ nodes: cy.nodes().length, edges: cy.edges().length });
  }, [ready, session]);

  // Keep Cytoscape's selection in step with the app selection.
  useEffect(() => {
    const cy = cyRef.current;
    if (!ready || !cy) return;
    cy.elements(':selected').unselect();
    if (!selection) return;
    const element = cy.getElementById(selection.id);
    if (element.empty()) return;
    element.select();
    if (selection.kind === 'node') {
      const p = element.renderedPosition();
      if (p.x < 0 || p.y < 0 || p.x > cy.width() || p.y > cy.height()) cy.center(element);
    }
  }, [ready, selection, session]);

  // Resize with the container (sheets opening, orientation changes).
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => cyRef.current?.resize());
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const zoomBy = (factor: number): void => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };
  const fit = (): void => {
    cyRef.current?.fit(undefined, 40);
  };

  const empty = ready && drawn.nodes <= 1;
  const summary =
    `${drawn.nodes} nodes and ${drawn.edges} edges for ${session.label}. ` +
    `${session.entryPoints.size} entry points and ${session.crownJewels.size} crown jewels. ` +
    (selection ? `Selected ${selection.kind}: ${selection.id}.` : 'Nothing selected. Use the node list to browse every node with the keyboard.');

  return (
    <section aria-label="Security graph" className="relative min-h-0 min-w-0 overflow-hidden bg-background">
      {/* Cytoscape sets its container to position: relative, so the container needs a sized wrapper. */}
      <div className="absolute inset-0">
        <div
          ref={containerRef}
          role="img"
          aria-label={`Security graph of ${session.label}`}
          aria-describedby={summaryId}
          data-testid="graph-canvas"
          data-node-count={drawn.nodes}
          data-edge-count={drawn.edges}
          data-ready={ready ? 'true' : 'false'}
          className="h-full w-full"
        />
      </div>
      <p id={summaryId} className="sr-only">
        {summary}
      </p>

      <div className="absolute left-2 top-2 flex max-w-[calc(100%-1rem)] flex-col gap-2">
        <Legend />
      </div>

      <div className="absolute bottom-2 right-2 flex gap-2" role="group" aria-label="Graph view controls">
        <button type="button" className={BUTTON} onClick={() => zoomBy(1.25)} aria-label="Zoom in">
          +
        </button>
        <button type="button" className={BUTTON} onClick={() => zoomBy(0.8)} aria-label="Zoom out">
          -
        </button>
        <button type="button" className={BUTTON} onClick={fit}>
          Fit
        </button>
      </div>

      {empty ? (
        <p className="absolute inset-x-4 top-1/2 -translate-y-1/2 rounded-md border border-border bg-surface p-4 text-center text-sm" data-testid="graph-empty">
          No resources found in this plan. Open Diagnostics to see what the parser skipped.
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="absolute inset-x-4 top-1/2 -translate-y-1/2 rounded-md border border-critical bg-surface p-4 text-center text-sm">
          The graph could not be drawn. The node list still works.
        </p>
      ) : null}
    </section>
  );
}
