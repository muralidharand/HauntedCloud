'use client';

import { useId, type ChangeEvent } from 'react';
import { HOUSES, type HouseId } from './houses';

interface TopBarProps {
  houseId: HouseId | null;
  label: string;
  busy: boolean;
  onHouse: (id: HouseId) => void;
  onUpload: (file: File) => void;
  /** When given, a Lights on / Lights off button switches between the maze and this plain view. */
  view?: 'maze' | 'analyst';
  onToggleView?: () => void;
}

export function TopBar({ houseId, label, busy, onHouse, onUpload, view, onToggleView }: TopBarProps) {
  const pickerId = useId();
  const uploadId = useId();

  const handleFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    // Reset so choosing the same file again fires another change event.
    event.target.value = '';
    if (file) onUpload(file);
  };

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-3">
      <h1 className="text-base font-semibold">
        Cloud analyst view
        <span className="ml-2 text-sm font-normal text-text-muted">runs in your browser</span>
      </h1>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={pickerId} className="text-sm text-text-muted">
          Sample cloud
        </label>
        <select
          id={pickerId}
          value={houseId ?? ''}
          onChange={(e) => onHouse(e.target.value as HouseId)}
          className="min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm text-text"
        >
          {houseId === null ? (
            <option value="" disabled>
              (uploaded file)
            </option>
          ) : null}
          {HOUSES.map((house) => (
            <option key={house.id} value={house.id}>
              {house.id} ({house.difficulty})
            </option>
          ))}
        </select>
      </div>

      <div>
        <label
          htmlFor={uploadId}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-accent px-3 text-sm text-text hover:bg-surface-raised has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
        >
          Upload plan.json
          <input id={uploadId} type="file" accept=".json,application/json" onChange={handleFile} className="sr-only" data-testid="upload-input" />
        </label>
      </div>

      {view !== undefined && onToggleView !== undefined ? (
        <button
          type="button"
          onClick={onToggleView}
          data-testid="toggle-view"
          aria-keyshortcuts="L"
          className="inline-flex min-h-11 items-center rounded-md border border-border bg-surface-raised px-3 text-sm text-text hover:border-accent"
        >
          {view === 'maze' ? 'Lights on (L)' : 'Lights off (L)'}
        </button>
      ) : null}
      <p className="min-w-0 truncate text-sm text-text-muted" data-testid="source-label">
        Source: <span className="text-text">{label}</span>
      </p>
      <p role="status" aria-live="polite" className="text-sm text-accent-hover">
        {busy ? 'Scanning...' : ''}
      </p>
    </header>
  );
}
