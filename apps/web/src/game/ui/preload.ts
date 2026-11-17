/**
 * Background preload of the maze code, Phaser and the tilesheet while the start screen is shown, so opening a
 * maze does not wait for the download. One download only: the promise is shared.
 */
import { TILESHEET_URL } from '../assets';

let loading: Promise<void> | null = null;

/** Start (or join) the preload. Resolves when the chunks and the tilesheet are in the browser cache. */
export function preloadGame(): Promise<void> {
  if (loading !== null) return loading;
  loading = (async () => {
    await Promise.all([import('./MazeView'), import('../render/boot')]);
    const response = await fetch(TILESHEET_URL, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`tilesheet request failed (${response.status})`);
    await response.arrayBuffer();
  })();
  loading.catch(() => {
    loading = null; // a failed preload may be retried once when a house is chosen
  });
  return loading;
}

interface ConnectionLike {
  saveData?: boolean;
}

/** Schedule the preload for browser idle time. Skipped when the user asked to save data. Returns a cancel function. */
export function scheduleGamePreload(): () => void {
  const connection = (navigator as Navigator & { connection?: ConnectionLike }).connection;
  if (connection?.saveData === true) return () => undefined;
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(() => void preloadGame().catch(() => undefined), { timeout: 2000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(() => void preloadGame().catch(() => undefined), 200);
  return () => window.clearTimeout(timer);
}
