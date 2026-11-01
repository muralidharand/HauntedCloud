---
inclusion: fileMatch
fileMatchPattern: ["apps/web/src/game/**", "apps/web/src/components/**", "apps/web/src/app/**"]
---

# Game and visual design

## Rule zero
Every spooky element must mean one real security concept. Decoration with no meaning is not allowed.

## Theme mapping (single source of truth: apps/web/src/game/theme.ts)
| Halloween element | Security meaning |
| --- | --- |
| Haunted door | Entry point (internet-facing) |
| Ghost trail | Attack path |
| Golden pumpkin | Crown jewel |
| Red fog | Blast radius, spreading hop by hop |
| Skeleton key | Stolen credential / role |
| Cursed key (glows) | Privilege escalation to admin |
| Locked crypt door | Edge needing a credential or IAM condition |
| Cobweb corridor | Unused permission (safe to remove) |
| Possessed mirror | AI agent that can be prompt-injected |
| Zombie room | Workload with critical CVE |
| Coffin | Plain-text secret |
| Garlic ward | Applied fix |
| Jack-o'-lantern | Honeytoken / decoy trap |
| Invisible ghost | Path step that would not be logged |
| Bottleneck bridge | Choke point |
| Menace level | Risk score |

## Maze generation
- Rooms = graph nodes; corridors = attacker edges.
- Layout by hop distance from `internet`: outer ring = entry points, inner sanctum = crown jewels.
- Deterministic: same graph → same maze (seed from a hash of node IDs).
- Fog of war in Haunt mode: only rooms adjacent to the player are revealed.

## Modes
1. Haunt (play attacker) — MVP.
2. Exorcist (place limited wards to seal all paths) — stretch.
3. Reality (user's own upload) — uses the same views.

## Visual style
- Dark mode default. Background near-black; primary accent purple (#A855F7 range) to match the Kiroween banner.
- Pixel font for headings only; readable sans-serif for all evidence text.
- Critical/fog = red; pumpkin = amber/gold; trail = purple glow.
- "Lights on" toggle switches to the plain analyst view (accessibility, no animation).

## Accessibility
- Never rely on color alone: icons + labels on every room.
- Keyboard play: arrows/WASD to move, Enter to inspect, F for fix.
- Respect `prefers-reduced-motion`.
- Sound off by default; toggle in settings.
