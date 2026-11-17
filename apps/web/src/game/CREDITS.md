# Credits

Every asset the maze uses, with its author and licence. A test (`safety.test.ts`) fails when a file under `apps/web/public/game/` is not listed here.

## Files under `public/game/`

| File | What | Author | Source | Licence |
| --- | --- | --- | --- | --- |
| `tiles/tiny-dungeon.png` | Dungeon tilesheet (floors, walls, doors, planks, the player sprite). The packed sheet `Tilemap/tilemap_packed.png` of the pack "Tiny Dungeon" 1.0, 16 x 16 pixels, 132 tiles, unchanged | Kenney (www.kenney.nl) | https://kenney.nl/assets/tiny-dungeon | Creative Commons Zero (CC0 1.0), http://creativecommons.org/publicdomain/zero/1.0/ |
| `tiles/LICENSE-tiny-dungeon.txt` | The licence file shipped inside the pack, unchanged | Kenney | same | CC0 1.0 |

The licence was checked on the pack page ("License: Creative Commons CC0") and in the pack's own `License.txt`.

## Procedural art (no file)

The icons (door, pumpkin, key, cursed key, ward, bridge marker, plus, arrow) are small pixel bitmaps written in `render/textures.ts` and drawn at start-up. They are original work for this project. No copyrighted characters or designs are used.

## Code

| Component | Licence |
| --- | --- |
| Phaser 3.90.0 (https://phaser.io) | MIT |

## Fonts and sound

The game uses the system sans-serif font. There is no sound.
