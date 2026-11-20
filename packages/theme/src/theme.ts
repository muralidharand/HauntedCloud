/**
 * Halloween names, icons and labels: the only mapping from engine concepts to themed words
 * (structure.md; game-design.md "Theme mapping"). Model, state and shared code use the engine ids on the left.
 * Rule zero: every row means one real security concept.
 */
export type ConceptId =
  | 'entryPoint'
  | 'attackPath'
  | 'crownJewel'
  | 'blastRadius'
  | 'identityKey'
  | 'adminKey'
  | 'fixApplied'
  | 'chokePoint'
  | 'riskScore'
  | 'conditionalEdge'
  | 'hiddenRooms'
  | 'unloggedCorridor'
  | 'decoy';

export interface ThemeEntry {
  /** Display name in the UI. */
  name: string;
  /** Icon id drawn by render/textures.ts (a procedural texture or a tile). */
  icon: string;
  /** Short text that accompanies the icon, so meaning is never carried by the icon or colour alone. */
  label: string;
  /** What it means in security terms (shown in help text). */
  meaning: string;
}

export const THEME: Record<ConceptId, ThemeEntry> = {
  entryPoint: { name: 'Haunted door', icon: 'door', label: 'door', meaning: 'Entry point (internet-facing)' },
  attackPath: { name: 'Ghost trail', icon: 'trail', label: 'trail', meaning: 'Attack path' },
  crownJewel: { name: 'Golden pumpkin', icon: 'pumpkin', label: 'pumpkin', meaning: 'Crown jewel (sensitive data store or secret)' },
  blastRadius: { name: 'Red fog', icon: 'fog', label: 'red fog', meaning: 'Blast radius, spreading hop by hop' },
  identityKey: { name: 'Skeleton key', icon: 'key', label: 'key', meaning: 'Stolen credential or role' },
  adminKey: { name: 'Cursed key', icon: 'cursed-key', label: 'cursed key', meaning: 'Privilege escalation to admin' },
  fixApplied: { name: 'Garlic ward', icon: 'ward', label: 'sealed by fix', meaning: 'Applied fix' },
  chokePoint: { name: 'Bottleneck bridge', icon: 'bridge-marker', label: 'bridge', meaning: 'Choke point: the step that closes the most paths' },
  riskScore: { name: 'Menace level', icon: 'menace', label: 'menace', meaning: 'Risk score' },
  conditionalEdge: { name: 'Flickering corridor', icon: 'flicker', label: 'maybe', meaning: 'Conditional edge (depends on a condition)' },
  unloggedCorridor: { name: 'Invisible ghost corridor', icon: 'flicker', label: 'not logged', meaning: 'Corridor whose step would not be logged' },
  decoy: { name: "Jack-o'-lantern", icon: 'lantern', label: 'lantern', meaning: "Decoy (honeytoken): a trap on the attacker's route that records the touch and raises an alarm" },
  hiddenRooms: { name: 'Rooms not shown', icon: 'fog-tile', label: 'not shown', meaning: 'Nodes outside the visible set' },
};

/** Words that must not appear in the model, analyst or engine code. Used by the wording tests. */
export const THEMED_WORDS = ['haunt', 'ghost', 'pumpkin', 'fog', 'cursed', 'crypt', 'zombie', 'coffin', 'garlic', 'lantern', 'skeleton', 'menace', 'possessed', 'spooky'] as const;
