import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/main';
import { createWatcher, watchWithFallback, type Cancel, type WatchDeps } from '../src/watch';

/** A clock and scheduler the test moves by hand. */
function fakeTime() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    schedule: (fn: () => void, ms: number): Cancel => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return () => {
        timers.delete(id);
      };
    },
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
    date: () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + now),
  };
}

function setup(options: { codes?: number[]; throwOn?: number; tty?: boolean } = {}) {
  const time = fakeTime();
  const log: string[] = [];
  const watched: string[][] = [];
  let onChange: () => void = () => undefined;
  let runs = 0;
  const codes = options.codes ?? [];
  const deps: WatchDeps = {
    run: () => {
      const n = runs++;
      log.push(`run ${n}`);
      if (options.throwOn === n) throw new Error('partly written file');
      return codes[n] ?? 0;
    },
    inputs: () => ['plan.json'],
    schedule: time.schedule,
    now: time.date,
    watchFiles: (paths, cb) => {
      watched.push([...paths]);
      onChange = cb;
      return () => log.push('close');
    },
    stderr: (t) => log.push(`stderr: ${t.trim()}`),
    ...(options.tty === true ? { clear: () => log.push('clear') } : {}),
  };
  return { time, log, watched, watcher: createWatcher(deps), change: () => onChange(), runs: () => runs };
}

describe('watch state machine', () => {
  it('runs once at start, prints a timestamp to stderr and watches the inputs', () => {
    const s = setup();
    s.watcher.start();
    expect(s.runs()).toBe(1);
    expect(s.log).toContain('stderr: [haunted] 2026-01-01T00:00:00.000Z running');
    expect(s.watched).toEqual([['plan.json'], ['plan.json']]); // before the run (so changes during it count) and refreshed after it
    expect(s.watcher.state()).toBe('idle');
  });

  it('debounces: several changes within 250 ms give one run', () => {
    const s = setup();
    s.watcher.start();
    s.change();
    s.time.advance(100);
    s.change();
    s.time.advance(100);
    s.change();
    s.time.advance(249);
    expect(s.runs()).toBe(1);
    expect(s.watcher.state()).toBe('waiting');
    s.time.advance(1);
    expect(s.runs()).toBe(2);
    s.time.advance(5000);
    expect(s.runs()).toBe(2);
  });

  it('a change during a run schedules exactly one more run after it', async () => {
    const time = fakeTime();
    let release: (code: number) => void = () => undefined;
    let runs = 0;
    let onChange: () => void = () => undefined;
    const watcher = createWatcher({
      run: () => {
        runs++;
        return new Promise<number>((resolve) => {
          release = resolve;
        });
      },
      inputs: () => ['plan.json'],
      schedule: time.schedule,
      now: time.date,
      watchFiles: (_p, cb) => {
        onChange = cb;
        return () => undefined;
      },
      stderr: () => undefined,
    });
    watcher.start();
    expect(watcher.state()).toBe('running');
    onChange();
    onChange();
    onChange();
    time.advance(1000);
    expect(runs).toBe(1); // no overlapping run
    release(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(watcher.state()).toBe('waiting');
    time.advance(250);
    expect(runs).toBe(2);
    release(0);
    await Promise.resolve();
    await Promise.resolve();
    time.advance(5000);
    expect(runs).toBe(2); // exactly one more
  });

  it('a failed run (exit 2) keeps watching and the next change runs again', () => {
    const s = setup({ codes: [2, 0] });
    s.watcher.start();
    expect(s.watcher.lastExitCode()).toBe(2);
    expect(s.watched).toHaveLength(2);
    s.change();
    s.time.advance(250);
    expect(s.runs()).toBe(2);
    expect(s.watcher.lastExitCode()).toBe(0);
  });

  it('a run that throws is reported on stderr and watching continues', () => {
    const s = setup({ throwOn: 0 });
    s.watcher.start();
    expect(s.log).toContain('stderr: haunted: partly written file');
    expect(s.watcher.lastExitCode()).toBe(2);
    expect(s.watched).toHaveLength(2);
    s.change();
    s.time.advance(250);
    expect(s.runs()).toBe(2);
  });

  it('re-reads the input list after each run', () => {
    const time = fakeTime();
    let current = ['a.json'];
    const seen: string[][] = [];
    let onChange: () => void = () => undefined;
    const watcher = createWatcher({
      run: () => {
        current = ['a.json', 'b.tf'];
        return 0;
      },
      inputs: () => current,
      schedule: time.schedule,
      now: time.date,
      watchFiles: (p, cb) => {
        seen.push([...p]);
        onChange = cb;
        return () => undefined;
      },
      stderr: () => undefined,
    });
    watcher.start();
    onChange();
    time.advance(250);
    expect(seen[1]).toEqual(['a.json', 'b.tf']);
  });

  it('clears the screen only when a clear function is given (stdout is a TTY)', () => {
    const tty = setup({ tty: true });
    tty.watcher.start();
    expect(tty.log).toContain('clear');
    const plain = setup();
    plain.watcher.start();
    expect(plain.log).not.toContain('clear');
  });

  it('stop returns the exit code of the last run, closes the watcher and cancels the timer', () => {
    const s = setup({ codes: [0, 1] });
    s.watcher.start();
    s.change();
    s.time.advance(250);
    s.change();
    expect(s.time.pending()).toBe(1);
    expect(s.watcher.stop()).toBe(1);
    expect(s.time.pending()).toBe(0);
    expect(s.log[s.log.length - 1]).toBe('close');
    s.change();
    s.time.advance(1000);
    expect(s.runs()).toBe(2);
  });

  it('stop before any run finishes returns 2', () => {
    expect(setup().watcher.stop()).toBe(2);
  });
});

describe('polling fallback', () => {
  it('polls by mtime every second when the native watcher cannot start', () => {
    const time = fakeTime();
    const mtimes = new Map<string, number | null>([['plan.json', 1]]);
    let changes = 0;
    const stop = watchWithFallback(['plan.json'], () => changes++, {
      native: () => {
        throw new Error('ENOSPC');
      },
      mtime: (p) => mtimes.get(p) ?? null,
      schedule: time.schedule,
    });
    time.advance(3000);
    expect(changes).toBe(0);
    mtimes.set('plan.json', 2);
    time.advance(999);
    expect(changes).toBe(0);
    time.advance(1);
    expect(changes).toBe(1);
    time.advance(3000);
    expect(changes).toBe(1);
    mtimes.set('plan.json', null); // deleted
    time.advance(1000);
    expect(changes).toBe(2);
    stop();
    expect(time.pending()).toBe(0);
  });

  it('switches one path to polling when its native watcher fails later, and leaves the others native', () => {
    const time = fakeTime();
    const mtimes = new Map<string, number | null>([['a', 1], ['b', 1]]);
    const failers = new Map<string, () => void>();
    const natives = new Map<string, () => void>();
    let closed = 0;
    let changes = 0;
    watchWithFallback(['a', 'b'], () => changes++, {
      native: (p, onChange, onError) => {
        failers.set(p, onError);
        natives.set(p, onChange);
        return () => closed++;
      },
      mtime: (p) => mtimes.get(p) ?? null,
      schedule: time.schedule,
    });
    expect(time.pending()).toBe(0); // nothing polled while the native watchers work
    natives.get('a')?.();
    expect(changes).toBe(1);
    failers.get('b')?.();
    expect(closed).toBe(1);
    expect(time.pending()).toBe(1);
    mtimes.set('b', 5);
    time.advance(1000);
    expect(changes).toBe(2);
  });

  it('close stops the native watchers', () => {
    const time = fakeTime();
    let closed = 0;
    const stop = watchWithFallback(['a', 'b'], () => undefined, {
      native: () => () => closed++,
      mtime: () => 1,
      schedule: time.schedule,
    });
    stop();
    expect(closed).toBe(2);
  });
});

describe('haunted scan --watch (command line)', () => {
  const cwd = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  it('prints the first result, keeps running, and ends with the exit code of the last run on SIGINT', () => {
    const time = fakeTime();
    let out = '';
    let err = '';
    let sigint: () => void = () => undefined;
    let exit: number | null = null;
    const code = runCli(['scan', 'fixtures/haunted-houses/manor/plan.json', '--watch', '--fail-on', 'critical'], {
      cwd,
      env: {},
      stdoutIsTTY: false,
      write: (s, t) => {
        if (s === 'stdout') out += t;
        else err += t;
      },
      watch: { schedule: time.schedule, now: time.date, onSigint: (h) => (sigint = h), setExitCode: (c) => (exit = c) },
    });
    expect(code).toBe(1);
    expect(out).toContain('haunted scan');
    expect(out).not.toContain('\u001b[2J'); // no clear when stdout is not a TTY
    expect(err).toContain('[haunted] 2026-01-01T00:00:00.000Z running');
    sigint();
    expect(exit).toBe(1);
  });

  it('keeps watching when the plan is missing (exit 2 for that run)', () => {
    const time = fakeTime();
    let err = '';
    let sigint: () => void = () => undefined;
    let exit: number | null = null;
    runCli(['scan', 'no-such-plan.json', '--watch'], {
      cwd,
      env: {},
      stdoutIsTTY: false,
      write: (s, t) => {
        if (s === 'stderr') err += t;
      },
      watch: { schedule: time.schedule, now: time.date, onSigint: (h) => (sigint = h), setExitCode: (c) => (exit = c) },
    });
    expect(err).toContain('Cannot read no-such-plan.json');
    sigint();
    expect(exit).toBe(2);
  });

  it('is a usage error without a watch host', () => {
    expect(runCli(['scan', 'fixtures/haunted-houses/manor/plan.json', '--watch'], { cwd, env: {}, stdoutIsTTY: false, write: () => undefined })).toBe(2);
  });
});