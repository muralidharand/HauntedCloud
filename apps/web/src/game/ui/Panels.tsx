'use client';
/** Text panels that mirror the canvas: exits, move log, room list, key ring, bridge and blast radius. All text from engine output. */
import { stepKey } from '@hauntedcloud/engine';
import { displayLine, displayText } from '@/analyst/text';
import { loggedBadge } from '@/analyst/wording';
import type { BlastView } from '../model/blast-view';
import { exitsOf } from '../model/directions';
import type { Keys } from '../model/keys';
import { revealed } from '../model/reveal';
import type { Corridor, Maze, Move, Run, RunAction, StepFacts } from '../model/types';
import { THEME } from '../theme';
import { closesText, count, plural } from './plural';
import { Tip } from './Tip';

const loggedWord = (v: boolean | null): string => loggedBadge(v).text;
const nameOf = (maze: Maze, id: string): string => (id === 'internet' ? 'Internet' : displayText(maze.rooms.get(id)?.name ?? id));

export function StepFactsText({ step }: { step: StepFacts }) {
  return (
    <>
      <p className="text-sm">
        {step.kinds.join(' + ')} · technique {displayText(step.technique)} · {step.confidence} · {loggedWord(step.logged)} · weight {step.weight}
      </p>
      <p className="text-xs text-text-muted">
        {displayText(step.evidence.file)}, {displayLine(step.evidence.line)}
      </p>
      <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-background p-2 font-sans text-xs text-text">{displayText(step.evidence.statement)}</pre>
    </>
  );
}

export function ExitList({ maze, run, onRun }: { maze: Maze; run: Run; onRun: (a: RunAction) => void }) {
  if (run.status === 'choosing') {
    return (
      <div>
        <p className="mb-2 text-sm text-text-muted">Choose an entry point (a {THEME.entryPoint.name.toLowerCase()}).</p>
        <ul className="flex flex-wrap gap-2">
          {maze.entryPoints.map((id) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => onRun({ type: 'choose-entry', room: id })}
                className="min-h-11 rounded-md border border-border bg-surface-raised px-3 text-left text-sm hover:border-accent"
                data-testid={`enter-${id}`}
              >
                Enter through {nameOf(maze, id)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const exits = exitsOf(maze, run);
  if (exits.length === 0) return <p className="text-sm text-text-muted">No exits from here.</p>;
  return (
    <ul className="grid gap-2">
      {exits.map((e) => (
        <li key={e.corridor.id}>
          <button
            type="button"
            disabled={run.status === 'won'}
            onClick={() => onRun({ type: 'move', room: e.corridor.to })}
            aria-disabled={!e.passable}
            className="min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-left text-sm hover:border-accent aria-disabled:opacity-70"
            data-testid={`exit-${e.corridor.to}`}
          >
            <span className="font-medium">{nameOf(maze, e.corridor.to)}</span>{' '}
            <span className="text-text-muted">
              ({e.side} side, {e.corridor.kinds.join(' + ')}, {e.corridor.technique}
              {e.corridor.state === 'maybe' ? ', maybe' : ''}
              {e.corridor.state === 'warded' ? ', sealed by fix' : ''}
              {e.corridor.state === 'residual' ? ', residual' : ''}
              {e.corridor.state === 'new' ? ', new after fix' : ''})
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MoveLog({ maze, moves }: { maze: Maze; moves: readonly Move[] }) {
  if (moves.length === 0) return <p className="text-sm text-text-muted">No moves yet.</p>;
  return (
    <ol className="grid gap-3" data-testid="move-log">
      {moves.map((m, i) => (
        <li key={`${m.from}>${m.to}`} className="rounded-md border border-border p-2">
          <p className="text-sm font-medium">
            {i + 1}. {nameOf(maze, m.from)} to {nameOf(maze, m.to)}
          </p>
          <StepFactsText step={m.step} />
        </li>
      ))}
    </ol>
  );
}

export function RoomList({ maze, run, onSelect }: { maze: Maze; run: Run; onSelect: (id: string) => void }) {
  const seen = revealed(maze, run);
  return (
    <table className="w-full text-left text-sm" data-testid="room-list">
      <caption className="sr-only">Rooms of the maze</caption>
      <thead className="text-text-muted">
        <tr>
          <th scope="col">Room</th>
          <th scope="col">Type</th>
          <th scope="col">Role</th>
          <th scope="col">State</th>
        </tr>
      </thead>
      <tbody>
        {[...maze.rooms.values()].map((room) => {
          const known = seen.has(room.id);
          return (
            <tr key={room.id} className="border-t border-border">
              <td className="py-1 pr-2">
                {known ? (
                  <button type="button" onClick={() => onSelect(room.id)} className="min-h-8 text-left underline decoration-dotted hover:text-accent-hover">
                    {displayText(room.name)}
                  </button>
                ) : (
                  <span className="text-text-muted">Unrevealed room</span>
                )}
              </td>
              <td>{known ? room.type : 'unknown'}</td>
              <td>{known ? [room.isEntryPoint ? 'entry point' : '', room.isCrownJewel ? 'crown jewel' : ''].filter(Boolean).join(', ') || 'none' : 'unknown'}</td>
              <td>{room.state === 'sealed' ? 'sealed' : known ? 'revealed' : 'hidden'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function KeyRing({ keys }: { keys: Keys }) {
  return (
    <Tip id={keys.adminKey !== null && keys.identityKeys.length === 0 ? 'cursed-key' : 'skeleton-key'}>
    <p className="text-sm" data-testid="key-ring" data-coach="key-ring">
      <span className="text-text-muted">Keys: </span>
      {keys.identityKeys.length === 0 && keys.adminKey === null ? 'none' : null}
      {keys.identityKeys.length > 0 ? `${THEME.identityKey.name} x${keys.identityKeys.length}` : null}
      {keys.identityKeys.length > 0 && keys.adminKey !== null ? ', ' : null}
      {keys.adminKey !== null ? `${THEME.adminKey.name} (${keys.adminKey.reason === 'admin-equivalent' ? 'admin-equivalent role' : 'privilege step'})` : null}
    </p>
    </Tip>
  );
}

/** The bottleneck bridge of the selected corridor, with a way into the Fix tab. */
export function BridgePanel({ corridor, onFix }: { corridor: Corridor | null; onFix: (key: string) => void }) {
  if (corridor === null || corridor.choke === null) return null;
  const c = corridor.choke;
  return (
    <section aria-label="Choke point" className="rounded-md border border-border p-3" data-testid="bridge-panel">
      <h3 className="text-sm font-semibold">
        {THEME.chokePoint.name}: {closesText(c.closes, c.of)}
      </h3>
      <p className="text-sm">{displayText(c.fix)}</p>
      <p className="text-xs text-text-muted">
        Fix cost {c.fixCost} of 5 (rule {c.rule}). {displayText(c.reason)}
      </p>
      <button
        type="button"
        onClick={() => onFix(stepKey(c))}
        className="mt-2 min-h-11 rounded-md border border-accent px-3 text-sm hover:bg-surface-raised"
        data-testid="bridge-fix"
      >
        Fix this
      </button>
    </section>
  );
}

export function BlastPanel({ view, maze }: { view: BlastView; maze: Maze }) {
  const { result } = view;
  return (
    <section aria-label="Blast radius" className="rounded-md border border-border p-3" data-testid="blast-panel">
      <h3 className="text-sm font-semibold">
        {THEME.blastRadius.name} from {nameOf(maze, result.start)}
      </h3>
      <p className="text-sm">
        {result.nodes.length} nodes reached, total sensitivity {result.totalSensitivity.toFixed(2)}, {result.crownJewels.length} crown jewels.
      </p>
      <ul className="text-sm">
        {[...view.rings.entries()].sort((a, b) => a[0] - b[0]).map(([hops, rooms]) => (
          <li key={hops}>
            hop {hops}: {rooms.map((r) => displayText(r.name)).join(', ')}
          </li>
        ))}
      </ul>
      {view.unrevealed > 0 ? <p className="text-xs text-text-muted">{count(view.unrevealed, 'reached room', 'reached rooms')} {plural(view.unrevealed, 'is', 'are')} not revealed yet.</p> : null}
      {view.notShown > 0 ? <p className="text-xs text-text-muted">{view.notShown} reached nodes are not shown in the maze.</p> : null}
    </section>
  );
}
