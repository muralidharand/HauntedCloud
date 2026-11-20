/**
 * Per-path detection result (.kiro/steering/detection-coverage.md, "Path result"): the step
 * values (least-logged edge), stealth, counts and label. Alerts are listed per step and never
 * change stealth or the label. Pure; no Node-only APIs.
 */
import { stepLogged } from '../analysis/collapse';
import type { AttackPath } from '../analysis/types';
import { compareStrings } from '../graph/ids';
import { edgeKey } from '../graph/serialize';
import type { DecoyAlarmMap, EdgeDetection, PathDetection, SourceId, StepAlert, StepDetection } from './types';

/**
 * The alert of one step: `alarm` when the target is a decoy whose alert route is wired and the step is recorded
 * (an alarm needs the touch event to reach EventBridge through a logging trail), else `may-alert` when GuardDuty
 * lists families, else none. `alarm` wins when both apply.
 */
function stepAlert(to: string, logged: boolean | null, alerts: readonly string[], decoys: DecoyAlarmMap): StepAlert | null {
  if (decoys.get(to)?.alertWired === true && logged === true) return { basis: 'alarm' };
  if (alerts.length > 0) return { basis: 'may-alert', families: [...alerts] };
  return null;
}

function stepDetection(step: AttackPath['steps'][number], byKey: ReadonlyMap<string, EdgeDetection>, decoys: DecoyAlarmMap): StepDetection {
  const edges = step.edges.map((e): EdgeDetection => byKey.get(edgeKey({ from: step.from, to: step.to, kind: e.kind })) ?? { key: '', logged: e.logged, sources: [], alerts: [], reason: 'unverified-mapping' });
  const logged = stepLogged(edges);
  const decisive = edges.find((e) => e.logged === false) ?? edges.find((e) => e.logged === null) ?? (edges[0] as EdgeDetection);
  const sources = new Set<SourceId>();
  for (const e of edges) if (e.logged === true) for (const s of e.sources) sources.add(s);
  const alerts = [...new Set(edges.flatMap((e) => e.alerts))].sort(compareStrings);
  return {
    from: step.from,
    to: step.to,
    kind: step.kind,
    logged,
    sources: [...sources].sort(compareStrings) as SourceId[],
    alerts,
    alert: stepAlert(step.to, logged, alerts, decoys),
    reason: decisive.reason,
  };
}

const NO_DECOYS: DecoyAlarmMap = new Map();

/**
 * Per-path detection. `decoys` (empty by default) says which nodes are decoys with a wired alarm; real attack paths
 * never contain a decoy, so it matters only for a decoy route (`decoys/`).
 */
export function pathDetection(attackPaths: readonly AttackPath[], edges: readonly EdgeDetection[], decoys: DecoyAlarmMap = NO_DECOYS): PathDetection[] {
  const byKey = new Map(edges.map((e) => [e.key, e]));
  return attackPaths.map((path): PathDetection => {
    const steps = path.steps.map((s) => stepDetection(s, byKey, decoys));
    const silentSteps = steps.filter((s) => s.logged === false).length;
    const loggedSteps = steps.filter((s) => s.logged === true).length;
    const unknownSteps = steps.length - silentSteps - loggedSteps;
    const label: PathDetection['label'] =
      silentSteps === steps.length
        ? 'silent end to end'
        : loggedSteps === 0 && unknownSteps > 0
          ? 'visibility unknown'
          : loggedSteps > 0 && loggedSteps < steps.length
            ? 'partly visible'
            : null;
    const first = steps.findIndex((s) => s.logged === true);
    const alerted = steps.findIndex((s) => s.alert !== null);
    return {
      id: path.id,
      stealth: silentSteps / steps.length,
      loggedSteps,
      silentSteps,
      unknownSteps,
      label,
      firstLoggedStep: first < 0 ? null : first + 1,
      firstAlertedStep: alerted < 0 ? null : alerted + 1,
      firstAlertedBasis: alerted < 0 ? null : ((steps[alerted] as StepDetection).alert as StepAlert).basis,
      steps,
    };
  });
}
