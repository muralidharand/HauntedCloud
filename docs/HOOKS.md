# Agent hooks

## Already in the repo: `.kiro/hooks/hauntedcloud.json`
Four command hooks (Kiro IDE 1.0 format). They call npm scripts with `--if-present`, so they do nothing until the scripts exist.

| Hook | Trigger | Action |
| --- | --- | --- |
| test-rule-on-save | Edit a file in `packages/engine/src/rules/` | `npm run test:rules` |
| engine-property-tests-on-save | Edit analysis/graph/scoring/remediation code | `npm run test:engine` (includes fast-check properties) |
| refresh-fixture-snapshots | Edit a haunted-house `.tf`/`.json` | `npm run snapshots` |
| secret-scan-new-files | Any new file | `npm run secret-scan` |

If Kiro shows the file as invalid (formats change between versions), open the **Agent Hooks** panel, recreate each hook from the table above, and delete the JSON file.

## Create these agent (prompt) hooks in Kiro's Hooks panel
Use the panel so Kiro writes the exact format for your version. Describe each in plain words:

1. **Document new rules** — Trigger: file created matching `packages/engine/src/rules/*.ts`. Prompt: "Read the new rule file. Add or update its entry in docs/rules.md (ID, title, severity, domain, MITRE, CIS, what it detects, how to fix). Keep the table sorted by ID."
2. **Kiro journal** — Trigger: after a spec task finishes (post task execution). Prompt: "Append 2–3 lines to docs/KIRO_USAGE.md under today's date: which spec/task finished, which Kiro feature helped, and anything that had to be corrected."
3. **Steering guard** — Trigger: file edited matching `packages/engine/src/**/*.ts`. Prompt: "Check this file against .kiro/steering/structure.md and safety.md: no Halloween names in engine code, no Node-only APIs, no network calls, no live-cloud writes. Report violations only."
4. **Theme guard** — Trigger: file edited matching `apps/web/src/game/**`. Prompt: "Check every visual element against the mapping in .kiro/steering/game-design.md. Flag any spooky element without a security meaning."

Take a screenshot of hooks firing — it's great material for the demo video and write-up.
