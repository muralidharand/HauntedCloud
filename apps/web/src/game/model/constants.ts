/**
 * The single code definition of the "Maze game values" table in .kiro/steering/game-design.md.
 * constants.test.ts keeps the two equal. No other file defines these values.
 */
/** The maze shows at most this many rooms, except that the nodes of the top listed attack path are always shown. */
export const MAX_ROOMS = 40;

// Tile grid
/** Source tile size in pixels (drawn at an integer scale). */
export const TILE_SIZE = 16;
/** Every room is ROOM_W x ROOM_H tiles. */
export const ROOM_W = 5;
export const ROOM_H = 3;
/** Step between the outlines of two neighbouring rings, before any growth. */
export const MIN_RING_GAP = 2;
/** Empty tiles around the used area after the grid is cropped. */
export const MARGIN = 2;
/** Chebyshev half-size of the sanctum ring (h_0). */
export const SANCTUM_HALF = 3;
/** Minimum free tiles between two rooms on one ring. */
export const MIN_ROOM_GAP = 2;

// Ports: offsets along a side of the room rectangle (3 on each horizontal side, 2 on each vertical side).
export const PORT_OFFSETS_H = [0, 2, 4] as const;
export const PORT_OFFSETS_V = [0, 2] as const;

// Routing costs: 1 per cell + 2 per turn + 6 per bridge cell.
export const COST_STEP = 1;
export const COST_TURN = 2;
export const COST_BRIDGE = 6;

// Score
/** "good" rating: player weight up to par x this factor. */
export const RATING_GOOD_FACTOR = 1.5;
export const RATING_WORDS = { perfect: 'perfect', good: 'good', wandering: 'wandering' } as const;
export type Rating = keyof typeof RATING_WORDS;

/** A route search stops after this many expanded states; the link then becomes a tunnel. */
export const ROUTE_EXPANSION_CAP = 6000;
// Decoys (lantern-traps). The game-design.md rows call these LANTERN_BEAT_MS, LANTERN_GLOW_ALPHA and LANTERN_GLOW_RADIUS_TILES; the
// model uses plain terms, so the code names say decoy (constants.test.ts keeps the values equal to those rows).
/** The replay pause between two steps of the ghost replay (ms). */
export const REPLAY_DELAY_MS = 1100;
/** The replay pause when the route reaches the holder's room and the decoy lights: one ordinary replay beat. */
export const DECOY_BEAT_MS = REPLAY_DELAY_MS;
/** Alpha of the soft light under a lit decoy; 0 when it is not lit. */
export const DECOY_GLOW_ALPHA = 0.6;
/** Radius of that light in tiles. */
export const DECOY_GLOW_RADIUS_TILES = 2;

// Detection coverage
/** Alpha of the floor tiles of a corridor whose step is not logged (drawn with a dashed outline and the text "not logged"). */
export const INVISIBLE_CORRIDOR_ALPHA = 0.35;
/** Alpha of the player marker while the step that brought it to its room (or the replay step on screen) is not logged. */
export const UNLOGGED_MARKER_ALPHA = 0.45;
