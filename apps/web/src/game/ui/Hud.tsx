'use client';
import type { FixResultInput } from '../model/fix-overlay';
import type { Keys } from '../model/keys';
import type { Score } from '../model/score';
import { decoyState } from '../model/decoys';
import type { Decoy, DecoyState, Maze, Run, RunAction } from '../model/types';
import { displayText } from '@/analyst/text';
import { firstSeenText, labelText, stealthText } from '@/analyst/wording';
import { THEME } from '../theme';
import { GoalLine } from './GoalLine';
import { pathSeverity } from '@hauntedcloud/engine';
import { KeyRing } from './Panels';
import { MenaceBar } from './MenaceBar';
import { ReduceMotionToggle } from './ReduceMotionToggle';
import { SoundToggle } from './SoundToggle';
import { COUNT_UP_MS } from '../render/motion';
import { CountUp } from './motion-dom';
import { count, plural } from './plural';
import { Tip } from './Tip';
import { WinCard } from './WinCard';

interface HudProps {
  maze: Maze;
  run: Run;
  keys: Keys;
  score: Score;
  /** Before and after numbers of an approved fix (engine validation), or null. */
  fixNumbers: FixResultInput['numbers'] | null;
  /** Why the maze could not be rebuilt after a fix, or null. */
  fixProblem: string | null;
  onRun: (action: RunAction) => void;
  /** Opens the intro and glossary (the dialog keeps the focus, so this button is not given it back). */
  onHelp?: () => void;
  /** Opens the Fix tab with a choke point selected (Now seal it). */
  onSeal?: (key: string) => void;
}

const button =
  'min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent disabled:cursor-not-allowed disabled:opacity-50';

/** The words of a decoy state (game-design.md, "Lantern HUD strings"). Every number is the engine's. */
export function decoyText(state: DecoyState, decoy: Decoy): string {
  if (state === 'blind') return `No log can see this ${THEME.decoy.label}`;
  if (state === 'waiting') return 'Waiting';
  const alarm = decoy.firstAlertedStep === null ? 'No alarm' : `Alarm at step ${decoy.firstAlertedStep}`;
  return `Attacker detected at step ${decoy.detectedAtStep}. ${alarm}`;
}

/** The heads-up display: where the player is, the score against par, counts of what is not shown, and the controls. */
export function Hud({ maze, run, keys, score, fixNumbers, fixProblem, onRun, onHelp, onSeal }: HudProps) {
  const current = run.path[run.path.length - 1];
  const room = current === undefined ? null : maze.rooms.get(current);
  const replaying = run.replay !== null;
  const ghostReason = maze.noRoute ? 'No route to a crown jewel exists, so there is nothing to replay.' : null;
  return (
    <section aria-label="Heads-up display" className="grid gap-2 border-b border-border bg-surface px-3 py-2" data-testid="hud">
      <GoalLine maze={maze} run={run} />
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-sm" data-testid="hud-position">
          {room === null || room === undefined ? 'Choose an entry point.' : `In ${room.name}${room.hop === null ? '' : ` (hop ${room.hop})`}`}
        </p>
        <Tip id="weight-par">
          <p className="text-sm" data-testid="hud-score">
          Weight {score.weight}
          {score.par !== null ? ` · par ${score.par}` : ''}
          {run.status === 'won' && score.difference !== null ? ` · ${score.difference > 0 ? '+' : ''}${score.difference} · ${score.rating}` : ''}
          </p>
        </Tip>
        <KeyRing keys={keys} />
        {maze.riskScore !== null ? (
          <Tip id="menace">
            <div>
              <p className="text-sm">
                {THEME.riskScore.name} {maze.riskScore}
              </p>
              <MenaceBar score={maze.riskScore} critical={maze.topPath !== null && pathSeverity(maze.topPath) === 'critical'} />
            </div>
          </Tip>
        ) : null}
        {maze.topDetection !== null ? (
          <p className="text-sm" data-testid="hud-first-seen">
            Top route:{' '}
            <Tip id="first-seen">
              <span>{firstSeenText(maze.topDetection)}</span>
            </Tip>
            {' · '}
            <Tip id="stealth">
              <span>{stealthText(maze.topDetection.stealth)}</span>
            </Tip>
            {labelText(maze.topDetection.label) === null ? null : (
              <>
                {' · '}
                <Tip id="visibility">
                  <span>{labelText(maze.topDetection.label)}</span>
                </Tip>
              </>
            )}
          </p>
        ) : null}
        <p className="text-xs text-text-muted" data-testid="hud-hidden">
          <Tip id="rooms-not-shown">
            <span>{maze.hiddenRooms === 0 ? 'All rooms are shown.' : `${count(maze.hiddenRooms, 'room', 'rooms')} not shown.`}</span>
          </Tip>
          {maze.hiddenBridges > 0 ? (
            <>
              {' '}
              <Tip id="bridge">
                <span>{count(maze.hiddenBridges, 'bridge', 'bridges')} not shown.</span>
              </Tip>
            </>
          ) : null}
          {maze.tunnels > 0 ? ` ${count(maze.tunnels, 'link', 'links')} drawn as ${plural(maze.tunnels, 'a tunnel', 'tunnels')}.` : ''}
        </p>
      </div>

      {maze.decoys.length > 0 ? (
        <Tip id="lantern" className="w-fit">
          <ul aria-label={THEME.decoy.name} aria-live="polite" className="grid gap-1" data-testid="hud-decoys">
            {maze.decoys.map((decoy) => {
              const state = decoyState(maze, run, decoy);
              return (
                <li key={decoy.id} className="text-sm" data-testid="hud-decoy" data-state={state} data-room={decoy.room}>
                  {THEME.decoy.name} in {displayText(maze.rooms.get(decoy.room)?.name ?? decoy.room)}: {decoyText(state, decoy)}
                </li>
              );
            })}
          </ul>
        </Tip>
      ) : null}

      {run.status === 'won' ? <WinCard maze={maze} run={run} score={score} onSeal={onSeal} /> : null}
      {run.status === 'stuck' ? (
        <p role="status" className="rounded-md border border-border bg-surface-raised px-3 py-2 text-sm" data-testid="stuck-panel">
          Stuck: there is no way forward from here. Go back or restart.
        </p>
      ) : null}
      {maze.noRoute ? (
        <p className="rounded-md border border-border bg-surface-raised px-3 py-2 text-sm" data-testid="no-route">
          {maze.phase === 'after-fix' ? 'No winnable route remains after the fix.' : 'No route from the internet to a crown jewel exists in this cloud.'}
        </p>
      ) : null}
      {maze.phase === 'after-fix' && fixNumbers !== null ? (
        <p className="text-sm" data-testid="fix-numbers">
          After the fix: crown jewels reachable {fixNumbers.jewelsBefore} to <CountUp value={fixNumbers.jewelsAfter} from={fixNumbers.jewelsBefore} ms={COUNT_UP_MS} />; listed paths {fixNumbers.pathsBefore} to{' '}
          <CountUp value={fixNumbers.pathsAfter} from={fixNumbers.pathsBefore} ms={COUNT_UP_MS} />; top risk {fixNumbers.topRiskBefore} to <CountUp value={fixNumbers.topRiskAfter} from={fixNumbers.topRiskBefore} ms={COUNT_UP_MS} />.
        </p>
      ) : null}
      {fixProblem !== null ? (
        <p role="alert" className="text-sm text-critical">
          The maze could not be rebuilt after the fix: {fixProblem}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Tip id="restart">
          <button type="button" className={button} onClick={() => onRun({ type: 'restart' })} data-testid="restart">
            Restart
          </button>
        </Tip>
        <Tip id="back">
          <button type="button" className={button} disabled={run.moves.length === 0} onClick={() => onRun({ type: 'undo' })} data-testid="undo">
            Back
          </button>
        </Tip>
        {!replaying ? (
          <Tip id="ghost">
            <button type="button" className={button} disabled={ghostReason !== null} aria-describedby={ghostReason ? 'ghost-reason' : undefined} onClick={() => onRun({ type: 'replay-start' })} data-testid="ghost">
              Watch the ghost
            </button>
          </Tip>
        ) : (
          <>
            <Tip id="replay">
              <button type="button" className={button} onClick={() => onRun({ type: 'replay-next' })} data-testid="ghost-next">
                Next step
              </button>
            </Tip>
            <Tip id="replay">
              <button type="button" className={button} onClick={() => onRun({ type: 'replay-stop' })} data-testid="ghost-stop">
                Stop
              </button>
            </Tip>
          </>
        )}
        <Tip id="red-fog">
          <button
            type="button"
            className={button}
            disabled={current === undefined}
            aria-pressed={run.blast !== null}
            onClick={() => onRun({ type: 'toggle-blast', room: run.blast !== null ? null : (current ?? null) })}
            data-testid="blast-toggle"
          >
            Red fog
          </button>
        </Tip>
        <ReduceMotionToggle className={button} />
        <SoundToggle className={button} />
        {onHelp !== undefined ? (
          <Tip id="how-to-play">
            <button type="button" className={button} onClick={onHelp} data-keeps-focus data-testid="how-to-play">
              How to play
            </button>
          </Tip>
        ) : null}
      </div>
      {ghostReason !== null ? (
        <p id="ghost-reason" className="text-xs text-text-muted">
          {ghostReason}
        </p>
      ) : null}
      <p className="text-xs text-text-muted">Keys: arrows or W A S D move, Enter inspects, F fixes, L turns the lights on.</p>
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-accent-hover" data-testid="notice">
        {run.notice ?? ''}
      </p>
    </section>
  );
}
