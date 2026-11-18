/**
 * Per-path detection result (.kiro/steering/detection-coverage.md, "Path result"): the step
 * values (least-logged edge), stealth, counts and label. Alerts are listed per step and never
 * change stealth or the label. Pure; no Node-only APIs.
 */
import { stepLogged } from '../analysis/collapse';
import type { AttackPath } from '../analysis/types';
import { compareStrings } from '../graph/ids';
import { edgeKey } from '../graph/serialize';
import type { EdgeDetection, PathDetection, SourceId, StepDetection } from './types';

function stepDetection(step: AttackPath['steps'][number], byKey: ReadonlyMap<string, EdgeDetection>): StepDetection {
  const edges = step.edges.map((e): EdgeDetection => byKey.get(edgeKey({ from: step.from, to: step.to, kind: e.kind })) ?? { key: '', logged: e.logged, sources: [], alerts: [], reason: 'unverified-mapping' });
  const logged = stepLogged(edges);
  const decisive = edges.find((e) => e.logged === false) ?? edges.find((e) => e.logged === null) ?? (edges[0] as EdgeDetection);
  const sources = new Set<SourceId>();
  for (const e of edges) if (e.logged === true) for (const s of e.sources) sources.add(s);
  return {
    from: step.from,
    to: step.to,
    kind: step.kind,
    logged,
    sources: [...sources].sort(compareStrings) as SourceId[],
    alerts: [...new Set(edges.flatMap((e) => e.alerts))].sort(compareStrings),
    reason: decisive.reason,
  };
}

export function pathDetection(attackPaths: readonly AttackPath[], edges: readonly EdgeDetection[]): PathDetection[] {
  const byKey = new Map(edges.map((e) => [e.key, e]));
  return attackPaths.map((path): PathDetection => {
    const steps = path.steps.map((s) => stepDetection(s, byKey));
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
    return { id: path.id, stealth: silentSteps / steps.length, loggedSteps, silentSteps, unknownSteps, label, firstLoggedStep: first < 0 ? null : first + 1, steps };
  });
}
