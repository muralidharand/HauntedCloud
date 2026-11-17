'use client';
import { useCallback, useState } from 'react';
import { AnalystApp, type InitialSession } from '@/analyst/AnalystApp';
import type { HouseId } from '@/analyst/houses';
import { loadHouse } from '@/analyst/house-session';
import { loadPlan, type UiDiagnostic } from '@/analyst/load';
import { readUpload } from '@/analyst/read-upload';
import { preloadGame } from './preload';
import { StartScreen } from './StartScreen';

const afterPaint = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const firstMessage = (diagnostics: readonly UiDiagnostic[]): string => diagnostics.find((d) => d.severity === 'error')?.message ?? diagnostics[0]?.message ?? 'The file could not be loaded.';

/** Wait for the background preload; one retry when it failed. A second failure is left to the maze view's fallback. */
async function whenGameReady(): Promise<void> {
  try {
    await preloadGame();
  } catch {
    try {
      await preloadGame();
    } catch {
      /* MazeView shows the fallback notice */
    }
  }
}

/** First screen: the house picker. Once a cloud is scanned, the app (maze first, analyst view one toggle away) takes over. */
export function GameApp() {
  const [started, setStarted] = useState<InitialSession | null>(null);
  const [status, setStatus] = useState<'idle' | 'scanning' | 'loading'>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  const begin = useCallback(async (initial: InitialSession): Promise<void> => {
    setStatus('loading');
    await whenGameReady();
    setStarted(initial);
  }, []);

  const onHouse = useCallback(
    async (id: HouseId) => {
      setProblem(null);
      setStatus('scanning');
      await afterPaint();
      const outcome = loadHouse(id);
      if (!outcome.ok) {
        setStatus('idle');
        setProblem(firstMessage(outcome.diagnostics));
        return;
      }
      await begin({ session: outcome.session, houseId: id });
    },
    [begin],
  );

  const onUpload = useCallback(
    async (file: File) => {
      setProblem(null);
      setStatus('scanning');
      const read = await readUpload(file);
      if (!read.ok) {
        setStatus('idle');
        setProblem(firstMessage(read.diagnostics));
        return;
      }
      await afterPaint();
      const outcome = loadPlan(file.name, read.text);
      if (!outcome.ok) {
        setStatus('idle');
        setProblem(firstMessage(outcome.diagnostics));
        return;
      }
      await begin({ session: outcome.session, houseId: null });
    },
    [begin],
  );

  if (started !== null) return <AnalystApp initial={started} />;
  return (
    <>
      <StartScreen busy={status !== 'idle'} problem={problem} onHouse={onHouse} onUpload={onUpload} />
      <p role="status" aria-live="polite" className="sr-only" data-testid="start-status">
        {status === 'loading' ? 'Loading the maze' : ''}
      </p>
    </>
  );
}
