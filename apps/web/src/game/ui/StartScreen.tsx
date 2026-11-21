'use client';
import { useEffect, useId, type ChangeEvent } from 'react';
import { HOUSES, type HouseId } from '@/analyst/houses';
import { scheduleGamePreload } from './preload';
import { ScanLoader } from './ScanLoader';

const BLURB: Record<HouseId, string> = {
  manor: 'One web server and one customer bucket. The first route to find.',
  asylum: 'A public function, a role it can hand over, and a locked secret.',
  'possessed-lab': 'CI roles, a chatbot agent and several data stores. A hard one.',
};

interface StartScreenProps {
  busy: boolean;
  /** A short plain message about the last failed load, or null. */
  problem: string | null;
  onHouse: (id: HouseId) => void;
  onUpload: (file: File) => void;
}

/** The first screen: pick a sample cloud or open a plan.json. No scan has run yet. Preloads the maze in idle time. */
export function StartScreen({ busy, problem, onHouse, onUpload }: StartScreenProps) {
  const uploadId = useId();
  useEffect(() => scheduleGamePreload(), []);
  const handleFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onUpload(file);
  };
  return (
    <main className="mx-auto flex min-h-dvh max-w-4xl flex-col gap-8 px-4 py-10" data-testid="start-screen">
      <header>
        <h1 className="text-2xl font-semibold text-accent-hover">HauntedCloud</h1>
        <p className="mt-2 max-w-2xl text-text-muted">
          See your cloud through an attacker&apos;s eyes. Pick a sample cloud to enter its maze, or open your own Terraform plan. Everything runs in
          your browser.
        </p>
      </header>
      <section aria-label="Sample clouds">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-muted">Sample clouds</h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {HOUSES.map((house) => (
            <li key={house.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onHouse(house.id)}
                data-testid={`house-${house.id}`}
                className="flex min-h-11 w-full flex-col items-start gap-1 rounded-md border border-border bg-surface p-4 text-left hover:border-accent disabled:opacity-60"
              >
                <span className="text-base font-semibold text-text">{house.id}</span>
                <span className="text-xs uppercase tracking-wide text-accent-hover">{house.difficulty}</span>
                <span className="text-sm text-text-muted">{BLURB[house.id]}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Your own plan">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-muted">Your own plan</h2>
        <label
          htmlFor={uploadId}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-accent px-4 text-sm text-text hover:bg-surface-raised has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
        >
          Open plan.json
          <input id={uploadId} type="file" accept=".json,application/json" onChange={handleFile} className="sr-only" data-testid="start-upload" />
        </label>
        <p className="mt-2 text-xs text-text-muted">The file is read in memory and never stored or sent anywhere.</p>
      </section>
      <p role="status" aria-live="polite" className="min-h-6 text-sm text-accent-hover">
        {busy ? <ScanLoader label="Scanning..." /> : ''}
      </p>
      {problem !== null ? (
        <p role="alert" className="text-sm text-critical" data-testid="start-problem">
          {problem}
        </p>
      ) : null}
    </main>
  );
}
