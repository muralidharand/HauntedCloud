'use client';
import dynamic from 'next/dynamic';
import { stepKey } from '@hauntedcloud/engine';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Selection } from '@/analyst/state';
import { blastView } from '../model/blast-view';
import type { FixResultInput } from '../model/fix-overlay';
import { REPLAY_DELAY_MS } from '../model/constants';
import { keysFor } from '../model/keys';
import { scoreOf } from '../model/score';
import type { Maze, MazeInput, Run, RunAction, StepFacts } from '../model/types';
import { Hud } from './Hud';
import { CoachMark } from './CoachMark';
import { COACH_MARKS } from './copy';
import { HelpDialog, useOnboarding } from './HelpDialog';
import { visibleMark } from './onboarding';
import { sealTarget } from './seal';
import { useEffectList } from './motion-dom';
import { ScanLoader } from './ScanLoader';
import { ToastAnnouncer, ToastStack, type ToastItem } from './PageEffects';
import { noteAction, settleAll } from '../render/motion';
import { useReducedMotion } from './useReducedMotion';
import { revealed } from '../model/reveal';
import { BlastPanel, BridgePanel, ExitList, MoveLog, RoomList, StepFactsText } from './Panels';

const MazeView = dynamic(() => import('./MazeView'), {
  ssr: false,
  loading: () => (
    <p className="flex min-h-48 flex-1 items-center justify-center text-text-muted" role="status">
      <ScanLoader label="Loading the maze" />
    </p>
  ),
});

type PanelTab = 'exits' | 'log' | 'rooms';

interface MazeHostProps {
  maze: Maze;
  /** The engine input the maze was built from (the re-scan after an approved fix). */
  input: MazeInput;
  run: Run;
  selection: Selection | null;
  fixNumbers: FixResultInput['numbers'] | null;
  fixProblem: string | null;
  onRun: (action: RunAction) => void;
  onSelect: (selection: Selection) => void;
  onStartFix: (key: string) => void;
  onFailed: () => void;
  /** The sample cloud that was opened (the coach marks are for Manor), or null for an upload. */
  houseId?: string | null;
}

/** The maze screen: HUD, the canvas, and the text panels that mirror it. */
export function MazeHost({ maze, input, run, selection, fixNumbers, fixProblem, onRun: onRunRaw, onSelect, onStartFix, onFailed, houseId = null }: MazeHostProps) {
  const [tab, setTab] = useState<PanelTab>('exits');
  const [onboarding, onboardingDispatch] = useOnboarding();
  const [toasts, addToast, removeToast] = useEffectList<ToastItem>();
  // Every action finishes the running effects first (animations never block input) and is remembered for the scene.
  const onRun = useCallback(
    (action: RunAction) => {
      settleAll();
      noteAction(action);
      onRunRaw(action);
    },
    [onRunRaw],
  );
  const reducedMotion = useReducedMotion();
  const keys = useMemo(() => keysFor(maze, run), [maze, run]);
  const score = useMemo(() => scoreOf(maze, run), [maze, run]);
  const blast = useMemo(() => (run.blast === null ? null : blastView(input, maze, run, run.blast)), [input, maze, run]);
  const blastHops = useMemo(() => {
    if (blast === null) return null;
    return new Map(blast.result.nodes.map((n) => [n.node, n.hops] as const));
  }, [blast]);

  // The ghost replay advances by itself unless the user prefers reduced motion (then "Next step" steps it).
  useEffect(() => {
    if (run.replay === null || maze.replay === null) return;
    if (reducedMotion) return;
    if (run.replay.index >= maze.replay.steps.length) return;
    const timer = window.setTimeout(() => onRun({ type: 'replay-next' }), REPLAY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [run.replay, maze.replay, onRun, reducedMotion]);

  const selectedCorridor = useMemo(() => {
    if (selection?.kind !== 'edge') return null;
    return [...maze.corridors.values()].find((c) => c.edgeIds.includes(selection.id)) ?? null;
  }, [selection, maze]);
  // F: fix the selected choke point; with nothing selected, the first choke point the maze shows.
  const fixShortcut = (): void => {
    const choke = selectedCorridor?.choke ?? [...maze.corridors.values()].find((c) => c.choke !== null)?.choke ?? null;
    if (choke === null) onRun({ type: 'note', text: 'No choke point to fix in this maze.' });
    else onStartFix(stepKey(choke));
  };
  const selectedMissing = selection?.kind === 'node' && selection.id !== 'internet' && !maze.rooms.has(selection.id);

  const replayStep = run.replay !== null && run.replay.index > 0 ? (maze.replay?.steps[run.replay.index - 1] ?? null) : null;
  const replayFacts: StepFacts | null =
    replayStep === null
      ? null
      : {
          kinds: replayStep.edges.map((e) => e.kind),
          kind: replayStep.kind,
          technique: replayStep.technique,
          weight: replayStep.weight,
          confidence: replayStep.confidence,
          logged: replayStep.logged,
          evidence: replayStep.evidence,
        };

  // Coach marks (first Manor run): which one shows now, from Model facts only.
  const mark = visibleMark(onboarding, {
    isManor: houseId === 'manor',
    introOpen: onboarding.open,
    status: run.status,
    hasKey: keys.identityKeys.length > 0 || keys.adminKey !== null,
    pumpkinRevealed: maze.crownJewels.some((id) => revealed(maze, run).has(id)),
    sealAvailable: sealTarget(maze) !== null,
  });
  const markTarget = mark === null ? null : (COACH_MARKS[mark]?.target ?? null);
  const coachRoom = markTarget === 'door' ? maze.entryPoints[0] : markTarget === 'pumpkin' ? maze.crownJewels.find((id) => revealed(maze, run).has(id)) : undefined;
  const coach = (markTarget === 'door' || markTarget === 'pumpkin') && coachRoom !== undefined ? { target: markTarget, room: coachRoom } : null;  const tabs: [PanelTab, string][] = [
    ['exits', run.status === 'choosing' ? 'Entry points' : 'Exits'],
    ['log', `Move log (${run.moves.length})`],
    ['rooms', 'Rooms'],
  ];
  return (
    <div className="flex min-h-0 min-w-0 flex-col" data-testid="maze-host" data-phase={maze.phase}>
      <Hud maze={maze} run={run} keys={keys} score={score} fixNumbers={fixNumbers} fixProblem={fixProblem} onRun={onRun} onHelp={() => onboardingDispatch({ type: 'open-intro' })} onSeal={onStartFix} />
      <HelpDialog state={onboarding} dispatch={onboardingDispatch} />
      <MazeView maze={maze} run={run} selection={selection} blastHops={blastHops} onRun={onRun} onSelect={onSelect} onFixKey={fixShortcut} onFailed={onFailed} coach={coach} onToast={(text) => addToast({ text })} />
      <ToastStack items={toasts} onDone={removeToast} />
      <ToastAnnouncer text={toasts[toasts.length - 1]?.text ?? ''} />
      {mark !== null ? <CoachMark index={mark} onDone={() => onboardingDispatch({ type: 'dismiss-mark', index: mark })} onSkip={() => onboardingDispatch({ type: 'skip-coach' })} /> : null}
      <div className="max-h-[42%] min-h-0 overflow-auto border-t border-border bg-surface p-3">
        <div role="tablist" aria-label="Maze panels" className="mb-2 flex gap-2">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`maze-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="maze-panel"
              onClick={() => setTab(id)}
              className={`min-h-11 rounded-md border px-3 text-sm ${tab === id ? 'border-accent bg-surface-raised' : 'border-border'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div key={tab} role="tabpanel" id="maze-panel" aria-labelledby={`maze-tab-${tab}`} className="hc-fade grid gap-3">
          {replayFacts !== null ? (
            <section aria-label="Replay step" className="rounded-md border border-border p-2" data-testid="replay-step">
              <h3 className="text-sm font-semibold">
                Replay step {run.replay?.index} of {maze.replay?.steps.length}
              </h3>
              <StepFactsText step={replayFacts} />
            </section>
          ) : null}
          {tab === 'exits' ? <ExitList maze={maze} run={run} onRun={onRun} /> : null}
          {tab === 'log' ? <MoveLog maze={maze} moves={run.moves} /> : null}
          {tab === 'rooms' ? <RoomList maze={maze} run={run} onSelect={(id) => onSelect({ kind: 'node', id })} /> : null}
          <BridgePanel corridor={selectedCorridor} onFix={onStartFix} />
          {blast !== null ? <BlastPanel view={blast} maze={maze} /> : null}
          {selectedMissing ? (
            <p className="text-sm text-text-muted" data-testid="not-shown">
              The selected node is not shown in the maze (it is outside the visible set). The plain view shows everything.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
