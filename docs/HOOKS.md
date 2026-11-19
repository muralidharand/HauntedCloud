# Agent hooks

## Already in the repo: `.kiro/hooks/hauntedcloud.json`
Four command hooks (Kiro IDE 1.0 format). They call npm scripts with `--if-present`, so they do nothing until the scripts exist.

| Hook | Trigger | Action |
| --- | --- | --- |
| test-rule-on-save | Edit a file in `packages/engine/src/rules/` | `npm run test:rules` (prints "NO RULE TESTS FOUND" and runs nothing while `test/rules` is empty; no rule exists yet) |
| engine-property-tests-on-save | Edit analysis/graph/scoring/remediation code | `node scripts/related-tests.mjs`: only the tests of the edited file (unit and fast-check properties). See "Faster engine hook" below. The full suite stays `npm run test:engine` |
| refresh-fixture-snapshots | Edit a haunted-house `.tf`/`.json` | `npm run snapshots` |
| secret-scan-new-files | Any new file | `npm run secret-scan` |

## Faster engine hook
The `engine-property-tests-on-save` hook used to run the whole engine suite (about 35 s, 1100+ tests) on every save. It now runs `node scripts/related-tests.mjs`, which picks the tests of the edited file:

1. Kiro gives a command hook the saved file path and the session context as JSON on STDIN (an argument placeholder does not exist). The script scans that JSON for a `.ts` file under `packages/engine/src` or `packages/engine/test`. The documentation does not name the field, so the script does not rely on a name.
2. An edited test file runs by itself.
3. An edited source file runs the tests named after it: `src/analysis/fix-cost.ts` runs `test/**/fix-cost.test.ts` and `test/**/fix-cost.*.test.ts` (unit and property tests). Measured: `fix-cost.ts` about 6 s, `blast-radius.ts` about 14 s.
4. A source file with no test of its own name runs `npx vitest related <file> --run`.
5. If no engine file is found in the input, it runs `npx vitest --run --changed`.

Why not only `vitest related`: almost every test imports `src/index`, which re-exports every module, so `vitest related` picks 42 of the 48 test files for any edit (measured: about 34 s, the same as the full suite). The name rule in step 3 is what makes the hook fast. `vitest related` is only the fallback for files like `graph/ids.ts` that no test is named after. In that case, and with `--changed` while many files are uncommitted, the hook is as slow as the full suite; run the full suite with `npm run test:engine` before a commit either way.

Caveats: the field name of the STDIN JSON is not documented, so the script was tested with the JSON shapes in `docs/HOOKS.md` only by hand (`echo '{"file_path":"packages/engine/src/analysis/fix-cost.ts"}' | node scripts/related-tests.mjs`). The Kiro hooks page now documents a different file schema (`trigger`, `matcher`, `action`) than the `when` / `then` form this repo uses; the repo file was kept as it is and only the command changed.

If Kiro shows the file as invalid (formats change between versions), open the **Agent Hooks** panel, recreate each hook from the table above, and delete the JSON file.

## Create these agent (prompt) hooks in Kiro's Hooks panel
Use the panel so Kiro writes the exact format for your version. Describe each in plain words:

1. **Document new rules** — Trigger: file created matching `packages/engine/src/rules/*.ts`. Prompt: "Read the new rule file. Add or update its entry in docs/rules.md (ID, title, severity, domain, MITRE, CIS, what it detects, how to fix). Keep the table sorted by ID."
2. **Kiro journal** — Trigger: after a spec task finishes (post task execution). Prompt: "Append 2–3 lines to docs/KIRO_USAGE.md under today's date: which spec/task finished, which Kiro feature helped, and anything that had to be corrected."
3. **Steering guard** — Trigger: file edited matching `packages/engine/src/**/*.ts`. Prompt: "Check this file against .kiro/steering/structure.md and safety.md: no Halloween names in engine code, no Node-only APIs, no network calls, no live-cloud writes. Report violations only."
4. **Theme guard** — Trigger: file edited matching `apps/web/src/game/**`. Prompt: "Check every visual element against the mapping in .kiro/steering/game-design.md. Flag any spooky element without a security meaning."

Take a screenshot of hooks firing — it's great material for the demo video and write-up.
