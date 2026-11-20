# lantern-traps run log

Start HEAD: b98c258 on branch `dev`. Required path: the SECRET decoy end to end. Optional tasks 16, 17, 18 are not run.

## Task 1: steering follow-ups, schema and frozen keys
- Commit: f89574b `feat(lantern-traps): task 1 steering follow-ups, schema and frozen keys`
- Tests: engine `test/fixtures` 72 passed (haunted-houses, lantern-frozen-keys); web `tokens.test.ts` + `constants.test.ts` 12 passed.
- Files: `fixtures/haunted-houses/expected.schema.json` (optional `decoySuggestions`, `decoySuggestion`, `detectionMetrics`, `stepNumber` definitions), `.kiro/steering/game-design.md` (decoy node style table, lantern rows, theme row), `packages/engine/test/fixtures/pre-lantern-keys.json`, `lantern-frozen-keys.test.ts`.
- Differences from the design: the `node-decoy` token is a separate small table under the node type table (not a tenth row of it), so the existing tokens test (which equals the nine rows of `tokens.ts`) keeps passing until task 11.2 adds the code. Fill `#FDBA74`, shape `round-octagon`. `LANTERN_BEAT_MS` = 1100, equal to `REPLAY_DELAY_MS` in `MazeHost.tsx`. The frozen-key test allows notes to gain trailing lines (task 2.2 adds one).

## Task 2: lab answer key by hand
- Commit: see `git log` (message `feat(lantern-traps): task 2 lab answer key by hand`).
- Tests: engine `test/fixtures` + `test/detection` 16 files passed; `test/analysis`, `test/parsers/houses`, `test/remediation/houses-remediation` 16 files passed; `tsc --noEmit` clean. New test `test/fixtures/decoy-suggestions.test.ts` (7 tests, no engine).
- Derivation: `.agents/tasks/lantern-traps/lab-derivation.md`. Derived before any engine code.
- Differences from the design: none (holder, route, `loggedRoute`, P2 null to 4 / null to 4, P3 4 to 4 / null to 4, name `lab/prod/db-admin-backup`, decoy node id).
- Existing test edited: `test/detection/houses-detection.test.ts` frozen-snapshot test now ignores `decoySuggestions` and appended notes (the pre-detection snapshot predates both). Key fields are untouched.

## STOP 1 answer (user)
Lab key values APPROVED, continue to task 3. Required first: confirm the frozen-key tests still compare every pre-existing field and original note; they may ignore only the new top-level `decoySuggestions` and notes appended after the originals.

### Follow-up: tighten frozen-key test
- Commit: see `git log` (message `test(lantern-traps): tighten frozen-key test`).
- Result: `lantern-frozen-keys.test.ts` now has a `violations()` check over house, difficulty, entryPoints, crownJewels, attackPaths (id, nodes, edgeKinds, totalWeight, logged, stealth, label), chokePoints, requiredAccess, minimalFixSet, any new or removed top-level field, and the original notes (count, text, order). It also asserts firstLoggedStep derived from each path's logged list equals the value from the frozen snapshot. The older `pre-detection-keys` test in `houses-detection.test.ts` compares the whole key (minus logged/stealth/label, decoySuggestions, appended notes) and was left as it was after the earlier edit.
- Negative checks (in-memory copies of the frozen key, real key untouched): 14 mutations each make the check fail (removed, reordered and changed original note; changed logged, stealth, label, totalWeight, fixCost, difficulty; removed path, choke point, requiredAccess, crown jewel, entry point). A copy with only appended notes and decoySuggestions passes.
- Tests: engine test/fixtures + test/detection/houses-detection 4 files passed, tsc clean. git status shows only the test file (plus the unrelated maze-ascii files); possessed-lab/expected.json unchanged.

## Task 3: parser and loader facts
- Commit: abdca53 `feat(lantern-traps): task 3 parser and loader facts`
- Tests: engine suite (minus graph.properties, which was not run in this phase) 79 files, 1490 passed; `tsc --noEmit` clean. New: `test/parsers/decoy-facts.test.ts` (13), hand-written `test/fixtures/decoys/secret-decoy-plan.json` + README.
- Differences from the design: the redaction `ref` of a data source reference is cut to `data.<type>.<name>` (the loader sees `...random_password` attribute form first), other references are kept as written. `AlertRouteFacts` stores a topic as the plan address, the literal ARN as written, or `unknown` (the design said address or unknown). A sns topic policy with an unconditional events allow is recorded as `allowsEventsFrom: ['*']`. Event rule `pattern` is `{}` when the rule has no `event_pattern`. Three existing tests that used `aws_sns_topic` as an example of an unsupported type now use `aws_kinesis_stream` (mapper, plan-source), and `aws-tables` lists the new types. No `plan.json` of the three houses carries a redacted attribute with a reference that changed: house parser snapshots are identical.
- Lint note: two lint errors in the task 3 test file (`any`/unused) were only found by `npm run lint` in task 4 and fixed there.

## Task 4: decoy node model
- Commit: f508b49 `feat(lantern-traps): task 4 decoy node model`
- Tests: engine 90 files, 1598 passed (`test/decoys/recognise.test.ts` 12 new; includes `graph.properties`, which also passes alone in 33 s); `npm run lint` (all workspaces) clean.
- Differences from the design: `SourceError` gained severity `info` and an optional `code` (the `decoy-recognised` info diagnostic needs both; `loadPlanScan` maps them to `Diagnostic`). `BuildWarning.code` gained `DECOY_EDGE` (a decoy edge skipped in lenient mode) and `DECOY_PIN` (a pinned decoy ignored). A decoy with an outgoing edge in strict mode throws `INVALID_RESOURCE`. Blast radius adds `decoyCount` and a `decoys` id list, only when at least one decoy is reached; the BFS runs on a decoy-free view (`withoutDecoys` in `analysis/basics.ts`), so `truncated` and every old field are unchanged. `hopDistances` also uses that view. Only the secret shape is recognised (bucket shape belongs to the optional task). Two lint errors from tasks 1 to 3 test files fixed here (`houses-detection`, `lantern-frozen-keys`, `decoy-facts` tests; no assertion changed).

## Task 5: metrics alert and firstAlertedStep
- Commit: e0e9e72 `feat(lantern-traps): task 5 metrics alert and firstAlertedStep`
- Tests: `npm test` all workspaces passed after regeneration (engine 92 files 1620; cli 10 files; action 8 files; web 22 files); `npm run lint` clean. New `test/detection/first-alerted.test.ts` (8).
- Differences from the design: the decoy map input is `DecoyAlarmMap` (node id to `{ alertWired }`), third optional parameter of `pathDetection` (empty default, `scan()` passes none yet; task 6 passes it for decoy routes). `alert` and `firstAlerted*` are required fields of the result (not optional). `test/detection/path.test.ts` "alerts never change..." now excludes the two new metrics from the old-field comparison and asserts them.
- Consequential regeneration (not a design change): `apps/action/dist/index.js` (repo guard `test/dist.test.ts` compares it with the sources) and the 13 CLI golden JSON files. The golden diff is additive only (305 insertions, 0 deletions): `alert: null`, `firstAlertedStep: null`, `firstAlertedBasis: null`. Houses have no GuardDuty detector, so nothing is non-null. The dist and goldens are outside the engine; `--json` output of the CLI gains the three fields.
- Note: an unhandled `Timeout calling "onTaskUpdate"` worker RPC error appeared once in the full engine run with every test passing; environmental, did not repeat.
