---
inclusion: fileMatch
fileMatchPattern: ["apps/web/src/game/**", "apps/web/src/analyst/**", "apps/web/src/components/**", "apps/web/src/app/**", "apps/web/tailwind.config.*"]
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

## Color tokens (single source of truth; used as Tailwind theme tokens in `apps/web/tailwind.config.*`)
Dark mode only for the analyst view spec. No component may hard-code a hex value; use the token.
| Token | Value | Use |
| --- | --- | --- |
| `background` | `#0B0A10` | Page background |
| `surface` | `#15131D` | Panels, top bar, summary strip |
| `surface-raised` | `#1E1B29` | Drawer, menus, hovered rows |
| `border` | `#2A2635` | Dividers and outlines |
| `text` | `#ECE9F3` | Body text |
| `text-muted` | `#9A94A8` | Secondary text; also the conditional (dashed) edge colour |
| `accent` | `#A855F7` | Purple accent, focus ring, selection |
| `accent-hover` | `#C084FC` | Accent hover |
| `critical` | `#EF4444` | Critical, and the entry point outline |
| `crown-jewel` | `#F59E0B` | Crown jewel (gold) |
| `blast` | `#F87171` | Blast radius highlight (underlay of reached nodes) |
| `choke-point` | `#FB923C` | Choke point edges (thicker line, 4 px) |

Blast radius highlight by hop: the underlay of a reached node uses `blast` with opacity 0.75 (hop 1), 0.5 (hop 2) and 0.3 (hop 3 or more); the hop number is also written in the node label (`name (hop N)`) and in the panel, so colour and opacity are never the only carrier. The three opacities are code constants in `apps/web/src/analyst/tokens.ts` (`BLAST_OPACITY`) and are checked by the tokens test.
Removed edges after an approved fix (remediation loop): the edge keeps its own colour, is drawn dashed at opacity 0.35 (`REMOVED_EDGE_OPACITY` in `apps/web/src/analyst/tokens.ts`, checked by the tokens test) and its detail panel says "removed" in text. No new colour token.
### Node type styles (analyst view; colour plus shape so colour is never the only carrier)
Tokens `node-<type>` in the same Tailwind theme. A crown jewel uses the `crown-jewel` fill instead of its type fill (its shape stays); an entry point gets a 3 px `critical` outline.
| Node type | Token | Fill | Cytoscape shape |
| --- | --- | --- | --- |
| `internet` | `node-internet` | `#E2E8F0` | `star` |
| `entry` | `node-entry` | `#22D3EE` | `diamond` |
| `compute` | `node-compute` | `#60A5FA` | `round-rectangle` |
| `identity` | `node-identity` | `#F472B6` | `ellipse` |
| `policy` | `node-policy` | `#94A3B8` | `tag` |
| `data` | `node-data` | `#4ADE80` | `barrel` |
| `secret` | `node-secret` | `#C4B5FD` | `round-hexagon` |
| `ai` | `node-ai` | `#5EEAD4` | `round-pentagon` |
| `logging` | `node-logging` | `#A8A29E` | `rhomboid` |

Conditional edge = dashed line in `text-muted`. Contrast of every text and control colour on its background must meet WCAG 2.2 AA (checked by a test over this table).

## Accessibility
- Never rely on color alone: icons + labels on every room.
- Keyboard play: arrows/WASD to move, Enter to inspect, F for fix.
- Respect `prefers-reduced-motion`.
- Sound off by default; toggle in settings.
