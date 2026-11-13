'use client';

import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}
interface BoundaryState {
  failed: boolean;
}

/** If drawing the graph throws, say so and keep the rest of the page (node list, inspector) working. */
export class GraphErrorBoundary extends Component<Props, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <section aria-label="Security graph" className="grid place-items-center bg-background p-6">
          <p role="alert" className="rounded-md border border-critical bg-surface p-4 text-sm" data-testid="graph-error">
            The graph could not be drawn. The node list still works.
          </p>
        </section>
      );
    }
    return this.props.children;
  }
}
