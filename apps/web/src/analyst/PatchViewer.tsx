'use client';
import { displayText } from './text';

interface PatchViewerProps {
  /** `diff`: the unified diff of the proposal; `snippet`: the labelled snippet. The engine wrote the text. */
  mode: 'diff' | 'snippet';
  /** Why a snippet is shown instead of a diff (the engine's reason code). */
  reason?: string | undefined;
  text: string;
  testId?: string;
}

const REASONS: Record<string, string> = {
  'not-found': 'No Terraform file with this resource was provided, so the change is shown as a snippet.',
  ambiguous: 'The resource was found more than once, so the change is shown as a snippet.',
  module: 'The resource is inside a module, so the change is shown as a snippet.',
  indexed: 'The resource uses count or for_each, so the change is shown as a snippet.',
  'not-editable': 'The Terraform text could not be edited safely, so the change is shown as a snippet.',
  'no-value': 'A value is still needed, so the change is shown as a draft with a placeholder.',
};

/** Lines that change are marked with their +/- character and a bold weight, so the change never relies on colour. */
export function PatchViewer({ mode, reason, text, testId = 'patch-viewer' }: PatchViewerProps) {
  const lines = text.replace(/\n$/, '').split('\n');
  return (
    <div data-testid={testId} data-mode={mode}>
      <p className="mb-1 text-sm text-text-muted" data-testid="patch-mode">
        {mode === 'diff' ? 'Diff against your Terraform file' : 'Snippet'}
        {mode === 'snippet' && reason ? <span data-testid="patch-reason"> ({displayText(REASONS[reason] ?? reason)})</span> : null}
      </p>
      <pre className="overflow-x-auto rounded-md border border-border bg-surface p-3 text-xs leading-5" tabIndex={0} aria-label={mode === 'diff' ? 'Proposed diff' : 'Proposed snippet'}>
        {lines.map((line, index) => {
          const changed = mode === 'diff' && /^[+-]/.test(line) && !/^(\+\+\+|---)/.test(line);
          return (
            <span key={index} className={changed ? 'block bg-surface-raised font-semibold' : 'block'} data-changed={changed ? 'true' : undefined}>
              {line === '' ? ' ' : line}
            </span>
          );
        })}
      </pre>
    </div>
  );
}
