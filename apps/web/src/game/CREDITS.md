# Credits

Every asset the maze uses, with its author and licence. A test (`safety.test.ts`) fails when a file under `apps/web/public/game/` is not listed here.

## Files under `public/game/`

| File | What | Author | Source | Licence |
| --- | --- | --- | --- | --- |
| `tiles/tiny-dungeon.png` | Dungeon tilesheet (floors, walls, doors, planks, the player sprite). The packed sheet `Tilemap/tilemap_packed.png` of the pack "Tiny Dungeon" 1.0, 16 x 16 pixels, 132 tiles, unchanged | Kenney (www.kenney.nl) | https://kenney.nl/assets/tiny-dungeon | Creative Commons Zero (CC0 1.0), http://creativecommons.org/publicdomain/zero/1.0/ |
| `tiles/LICENSE-tiny-dungeon.txt` | The licence file shipped inside the pack, unchanged | Kenney | same | CC0 1.0 |

| `sfx/footstep.ogg` | Footstep (a move). `footstep04.ogg` of the pack "RPG Audio" 1.0, unchanged | Kenney (www.kenney.nl) | https://kenney.nl/assets/rpg-audio | CC0 1.0 |
| `sfx/key.ogg` | Key pickup. `metalClick.ogg` of "RPG Audio" 1.0, unchanged | Kenney | https://kenney.nl/assets/rpg-audio | CC0 1.0 |
| `sfx/ward.ogg` | A ward seals a corridor. `doorClose_2.ogg` of "RPG Audio" 1.0, unchanged | Kenney | https://kenney.nl/assets/rpg-audio | CC0 1.0 |
| `sfx/alarm.ogg` | Decoy alarm. `impactBell_heavy_000.ogg` of the pack "Impact Sounds" 1.0, unchanged | Kenney | https://kenney.nl/assets/impact-sounds | CC0 1.0 |
| `sfx/LICENSE-rpg-audio.txt`, `sfx/LICENSE-impact-sounds.txt` | The licence files shipped inside the two packs, unchanged | Kenney | same | CC0 1.0 |
The licence was checked on the pack page ("License: Creative Commons CC0") and in the pack's own `License.txt`.

## Procedural art (no file)

The icons (door, pumpkin, key, cursed key, ward, bridge marker, plus, arrow, ghost, particle dot) are small pixel bitmaps written in `render/textures.ts` and drawn at start-up. The key that flies to the key ring (`ui/PageEffects.tsx`) and the scanning ghost (`ui/ScanLoader.tsx`) are tiny inline SVGs drawn the same way. The particles (dust, confetti, the ghost's trail) are that one dot, tinted with the colour tokens. All of it is original work for this project. No copyrighted characters or designs are used.

## Code

| Component | Licence |
| --- | --- |
| Phaser 3.90.0 (https://phaser.io) | MIT |

## Fonts and sound

The game uses the system sans-serif font. There is no sound.

## Review media (`docs/media/`)
Screenshots (`p1-*.png`, `p2-*.png`) and recordings (`manor-run.gif`, `asylum-fix.gif`) of this project, captured with the Playwright MCP server and joined with `apps/web/scripts/frames-to-gif.mjs`. Original work; they show only the built-in haunted houses (fictional, intentionally vulnerable sample clouds, no real accounts or keys).