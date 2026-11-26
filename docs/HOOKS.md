# Agent hooks

## In the repo: `.kiro/hooks/`
Three command hooks, one file each, in the current Kiro hook format (`version`, `trigger`, `matcher`, `action`). An earlier version of this repo used the older `when` / `then` format in one file (`hauntedcloud.json`); it was replaced by these files on 2026-11-26 and the commands did not change, except that the engine hook now also covers `detection/`, `decoys/` and `parsers/`. The hooks call npm scripts with `--if-present`.

A fourth hook, `test-rule-on-save`, ran `npm run test:rules` when a file under `packages/engine/src/rules/` was saved. The rule layer was never built, so that folder does not exist and the hook could never fire. It was deleted on 2026-11-26. Saves under `remediation/fixes/` (the fix generators) are covered by `engine-property-tests-on-save`.

| Hook (file) | Trigger and matcher | Action |
| --- | --- | --- |
| `engine-property-tests-on-save` | `PostFileSave`, `packages/engine/src/(analysis\|graph\|scoring\|remediation\|detection\|decoys\|parsers)/*.ts` | `node scripts/related-tests.mjs`: only the tests of the saved file (unit and fast-check properties). See "Faster engine hook". The full suite stays `npm run test:engine` |
| `refresh-fixture-snapshots` | `PostFileSave`, `fixtures/haunted-houses/**/*.tf` or `*.json` | `npm run snapshots` (rewrites the engine-owned fields of each `expected.json`) |
| `secret-scan-new-files` | `PostFileCreate`, any file | `npm run secret-scan` |

## Which hooks were seen firing
Status on 2026-11-26. "Seen" means a screenshot or log of Kiro running the hook after a real save or create.

| Hook | Seen firing in Kiro | Evidence |
| --- | --- | --- |
| `engine-property-tests-on-save` | No | the script was run by hand with the saved-file JSON on STDIN (`echo '{"file_path":"packages/engine/src/analysis/fix-cost.ts"}' \| node scripts/related-tests.mjs`: 26 tests passed in about 4 s) |
| `refresh-fixture-snapshots` | No | `npm run snapshots` and `--check` were run by hand |
| `secret-scan-new-files` | No | `npm run secret-scan` was run by hand (and in CI) |

To record one: save a file under `packages/engine/src/analysis/`, or create any new file, and capture the hook's run in the Agent Hooks panel.
## Faster engine hook
The `engine-property-tests-on-save` hook used to run the whole engine suite on every save (about 35 s with 1100 tests when it was changed; 40 to 60 s with 1700+ tests today). It now runs `node scripts/related-tests.mjs`, which picks the tests of the edited file:

1. Kiro gives a command hook the saved file path and the session context as JSON on STDIN (an argument placeholder does not exist). The script scans that JSON for a `.ts` file under `packages/engine/src` or `packages/engine/test`. The documentation does not name the field, so the script does not rely on a name.
2. An edited test file runs by itself.
3. An edited source file runs the tests named after it: `src/analysis/fix-cost.ts` runs `test/**/fix-cost.test.ts` and `test/**/fix-cost.*.test.ts` (unit and property tests). Measured: `fix-cost.ts` about 6 s, `blast-radius.ts` about 14 s.
4. A source file with no test of its own name runs `npx vitest related <file> --run`.
5. If no engine file is found in the input, it runs `npx vitest --run --changed`.

Why not only `vitest related`: almost every test imports `src/index`, which re-exports every module, so `vitest related` picks 42 of the 48 test files for any edit (measured: about 34 s, the same as the full suite). The name rule in step 3 is what makes the hook fast. `vitest related` is only the fallback for files like `graph/ids.ts` that no test is named after. In that case, and with `--changed` while many files are uncommitted, the hook is as slow as the full suite; run the full suite with `npm run test:engine` before a commit either way.

Caveat: the field name of the STDIN JSON is not documented, so the script searches the JSON for a `.ts` path under `packages/engine` and was tested by hand with the shape shown above.

If Kiro shows a hook as invalid (formats change between versions), open the **Agent Hooks** panel and recreate it from the table above.

## Agent (prompt) hooks: proposed, not created
None of these exists in `.kiro/hooks/`. They were proposed at the start and not built; `docs/KIRO_USAGE.md` lists them in its hooks table for that reason. Create them in the Hooks panel if wanted:

1. **Document new rules** — Trigger: file created matching `packages/engine/src/rules/*.ts`. Prompt: "Read the new rule file. Add or update its entry in docs/rules.md (ID, title, severity, domain, MITRE, CIS, what it detects, how to fix). Keep the table sorted by ID."
2. **Kiro journal** — Trigger: after a spec task finishes (post task execution). Prompt: "Append 2–3 lines to docs/KIRO_USAGE.md under today's date: which spec/task finished, which Kiro feature helped, and anything that had to be corrected."
3. **Steering guard** — Trigger: file edited matching `packages/engine/src/**/*.ts`. Prompt: "Check this file against .kiro/steering/structure.md and safety.md: no Halloween names in engine code, no Node-only APIs, no network calls, no live-cloud writes. Report violations only."
4. **Theme guard** — Trigger: file edited matching `apps/web/src/game/**`. Prompt: "Check every visual element against the mapping in .kiro/steering/game-design.md. Flag any spooky element without a security meaning."


