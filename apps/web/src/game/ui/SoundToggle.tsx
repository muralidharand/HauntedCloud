'use client';
import { useSyncExternalStore } from 'react';
import { soundStore } from './sound';
import { Tip } from './Tip';

/** "Sound": off by default; on plays the four effects. The choice is remembered per browser. */
export function SoundToggle({ className }: { className: string }) {
  const on = useSyncExternalStore(soundStore.subscribe, soundStore.on, soundStore.getServerSnapshot);
  return (
    <Tip id="sound">
      <button type="button" className={className} aria-pressed={on} onClick={() => soundStore.set(!on)} data-testid="sound-toggle">
        {on ? 'Sound on' : 'Sound off'}
      </button>
    </Tip>
  );
}
