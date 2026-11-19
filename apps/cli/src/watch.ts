/**
 * `--watch`: a small state machine, no fs, no timers of its own. Everything it touches (timers, clock, file
 * watching) is injected, so the tests drive it with fake timers.
 *
 * States: idle -> (change) -> debounce 250 ms -> running -> idle. A change during a run sets `pending`, and
 * exactly one more run starts after the run ends. A failed run (exit code 2, a thrown error) is printed and
 * watching goes on. `stop()` returns the exit code of the last run.
 */
import { EXIT_USAGE, PROGRAM } from './exit-codes';

export const DEBOUNCE_MS = 250;
export const POLL_MS = 1000;

export type Cancel = () => void;

export interface WatchDeps {
  /** One run of the command: prints its own output and returns its exit code. May throw; a throw counts as exit 2. */
  run: () => number | Promise<number>;
  /** The files and directories to watch, read after each run (the `.tf` set may change). */
  inputs: () => readonly string[];
  schedule: (fn: () => void, ms: number) => Cancel;
  now: () => Date;
  /** Calls `onChange` when any of `paths` changes; the returned function stops it. */
  watchFiles: (paths: readonly string[], onChange: () => void) => Cancel;
  /** Progress and the timestamp line; stderr only. */
  stderr: (text: string) => void;
  /** Clear the screen; given only when stdout is a TTY. */
  clear?: () => void;
  debounceMs?: number;
}

export interface Watcher {
  /** Run once now and start watching. */
  start: () => void;
  /** A watched file changed. */
  change: () => void;
  /** Stop watching; returns the exit code of the last run (EXIT_USAGE when none finished). */
  stop: () => number;
  lastExitCode: () => number;
  /** For tests: `idle`, `waiting` (debounce timer set) or `running`. */
  state: () => 'idle' | 'waiting' | 'running';
}

const isPromise = (v: unknown): v is Promise<number> => typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

export function createWatcher(deps: WatchDeps): Watcher {
  const debounceMs = deps.debounceMs ?? DEBOUNCE_MS;
  let running = false;
  let pending = false;
  let stopped = false;
  let lastCode: number = EXIT_USAGE;
  let timer: Cancel | null = null;
  let closeWatch: Cancel | null = null;

  const arm = (): void => {
    timer?.();
    timer = deps.schedule(() => {
      timer = null;
      execute();
    }, debounceMs);
  };

  const finish = (code: number): void => {
    lastCode = code;
    running = false;
    if (stopped) return;
    closeWatch?.();
    closeWatch = deps.watchFiles(deps.inputs(), change);
    if (pending) {
      pending = false;
      arm();
    }
  };

  const execute = (): void => {
    if (stopped || running) return;
    running = true;
    // Watch while the run is going, so a change during it is not lost; the set is refreshed after the run.
    if (closeWatch === null) closeWatch = deps.watchFiles(deps.inputs(), change);
    deps.clear?.();
    deps.stderr(`[${PROGRAM}] ${deps.now().toISOString()} running\n`);
    const failed = (err: unknown): void => {
      deps.stderr(`${PROGRAM}: ${err instanceof Error ? err.message : 'the run failed'}\n`);
      finish(EXIT_USAGE);
    };
    try {
      const r = deps.run();
      if (isPromise(r)) r.then(finish, failed);
      else finish(r);
    } catch (err) {
      failed(err);
    }
  };

  function change(): void {
    if (stopped) return;
    if (running) {
      pending = true;
      return;
    }
    arm();
  }

  return {
    start: execute,
    change,
    stop: () => {
      stopped = true;
      timer?.();
      timer = null;
      closeWatch?.();
      closeWatch = null;
      return lastCode;
    },
    lastExitCode: () => lastCode,
    state: () => (running ? 'running' : timer === null ? 'idle' : 'waiting'),
  };
}

export interface FallbackDeps {
  /** Native watcher for one path (`fs.watch`). May throw; `onError` is called when it fails later. */
  native: (path: string, onChange: () => void, onError: () => void) => Cancel;
  /** Modification time in ms, or null when the path does not exist. */
  mtime: (path: string) => number | null;
  schedule: (fn: () => void, ms: number) => Cancel;
  pollMs?: number;
}

/**
 * Watch each path natively; a path whose native watcher cannot start or later fails is polled
 * by modification time every second instead (network drives, some Windows setups).
 */
export function watchWithFallback(paths: readonly string[], onChange: () => void, deps: FallbackDeps): Cancel {
  const pollMs = deps.pollMs ?? POLL_MS;
  const cancels = new Map<string, Cancel>();
  const polled = new Map<string, number | null>();
  let pollTimer: Cancel | null = null;
  let closed = false;

  const poll = (): void => {
    if (closed) return;
    for (const [path, last] of polled) {
      const now = deps.mtime(path);
      if (now !== last) {
        polled.set(path, now);
        onChange();
      }
    }
    pollTimer = deps.schedule(poll, pollMs);
  };
  const startPolling = (path: string): void => {
    cancels.get(path)?.();
    cancels.delete(path);
    polled.set(path, deps.mtime(path));
    if (pollTimer === null && !closed) pollTimer = deps.schedule(poll, pollMs);
  };

  for (const path of paths) {
    try {
      cancels.set(path, deps.native(path, onChange, () => startPolling(path)));
    } catch {
      startPolling(path);
    }
  }
  return () => {
    closed = true;
    pollTimer?.();
    pollTimer = null;
    for (const c of cancels.values()) c();
    cancels.clear();
    polled.clear();
  };
}
