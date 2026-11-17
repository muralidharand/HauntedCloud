/** Loads a built-in house into a ScanSession (shared by the start screen and the analyst app). */
import { findHouse, type House, type HouseId } from './houses';
import { loadPlan, type ScanSession, type UiDiagnostic } from './load';

/** The scan options of a built-in house: its required access and its main.tf (fixes are diffs against it). */
export const houseOptions = (house: House) => ({ requiredAccess: house.requiredAccess, sourceFiles: [{ name: `${house.id}/main.tf`, text: house.tf }] });

export type HouseOutcome = { ok: true; session: ScanSession } | { ok: false; diagnostics: UiDiagnostic[] };

export function loadHouse(id: HouseId): HouseOutcome {
  const house = findHouse(id);
  if (!house) return { ok: false, diagnostics: [{ severity: 'error', origin: 'build', message: `unknown sample cloud "${id}"` }] };
  const outcome = loadPlan(house.id, house.plan, houseOptions(house));
  return outcome.ok ? { ok: true, session: outcome.session } : { ok: false, diagnostics: outcome.diagnostics };
}

/** The bundled plans always load; a failure here is a bug. */
export function loadHouseSession(id: HouseId): ScanSession {
  const outcome = loadHouse(id);
  if (!outcome.ok) throw new Error(`built-in house "${id}" failed to load`);
  return outcome.session;
}
