# How Kiro was used to build HauntedCloud

> Fill this in AS YOU GO (a few lines per day). Judges read it to score Technological Implementation. At the end, turn it into the Devpost "How Kiro was used" write-up.

## Summary (write last)
_2–3 sentences: how Kiro changed the way this project was built._

## Kiro surfaces used
| Surface | Used for | How it differed |
| --- | --- | --- |
| Kiro IDE | Main development, specs, hooks | |
| Kiro CLI | | |
| Kiro Web | | |
| Kiro Crew | Parallel agents on separate specs (parsers / rules / game) | |

## Spec-driven development
- Specs created (in order): security-graph, iac-parsers, haunted-houses, attack-paths, blast-radius, security-rules, remediation-loop, maze-game, app-shell, detection-coverage, lantern-traps, crypt-keeper-narrator, cli-and-pr-bot.
- How I structured them: _one spec per engine module, data model first so every later spec shares one vocabulary._
- Spec vs vibe coding comparison: _example where the spec caught a design problem before code was written._

## Steering docs
| File | Mode | Biggest impact |
| --- | --- | --- |
| product.md / tech.md / structure.md | always | |
| graph-model.md | fileMatch (engine, game) | |
| security-rules.md | fileMatch (rules, analysis) | |
| game-design.md | fileMatch (web game) | |
| safety.md | always | |

Strategy that made the biggest difference: _…_

## Agent hooks
| Hook | What it automated | Effect on the workflow |
| --- | --- | --- |
| test-rule-on-save | | |
| engine-property-tests-on-save | | |
| refresh-fixture-snapshots | | |
| secret-scan-new-files | | |
| Document new rules (agent) | | |
| Kiro journal (agent) | | |

## Property-based testing
- Properties enabled: _list from graph-model.md_
- A bug PBT caught that unit tests missed: _…_

## MCP
- AWS Documentation MCP: _e.g. verified IAM action names and fix guidance_
- Playwright MCP: _e.g. tested the maze UI_
- GitHub MCP: _e.g. PR bot, commit history for "Ghost of commits past"_

## Custom agents / Kiro powers
- _…_

## Daily log
### 2026-11-01
- Set up repo, steering docs, hooks, MCP config. Next: Spec 1 (security-graph).
