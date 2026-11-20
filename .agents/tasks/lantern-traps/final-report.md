# lantern-traps: final report

Branch `dev`, start HEAD `b98c258`. Nothing was pushed. Required path only: the secret decoy end to end.

## What was built
- Engine: decoy node model (`decoy: true`, sensitivity 0, never a crown jewel, no outgoing edge, left out of paths, choke points, fix sets and blast radius counts; `decoyCount` is separate). Parser and loader facts for the random-password data source, the redaction `ref`, and the five alert route types.
- `firstAlertedStep` (+ `firstAlertedBasis`, `alert` per step) next to `firstLoggedStep`. `scan().decoys`. Holder and route analysis, placement.
- `decoy-secret` generator (category `decoy`, never in a fix set or Fix all): secret with generated value, holder policy, SNS topic, topic policy, EventBridge rule and target. Trap rule (`unlogged-trap`), `decoy-unwired`, `already-covered`, `name-collision`, `provider-too-old`, `needs-parameters` for account id, Region and the log bucket. Two-stage proof, validation (`decoy-changes-real` and the others), residual `decoy` mitigation.
- Analyst view (Decoys group, panel, alarm and first-seen wording), maze lantern (lit when the replay reaches the holder room, HUD `Attacker detected at step N` and `Alarm at step N`), theme row.
- Possessed Lab key `decoySuggestions` derived by hand (holder ECS task role; P2 firstLoggedStep null to 4, firstAlertedStep null to 4; P3 firstLoggedStep 4 to 4, firstAlertedStep null to 4). The engine produced the same values without any key edit.
- Docs: `docs/LANTERN_TRAPS.md`, `SPEC_PROMPTS.md`, pointers in `REMEDIATION.md` and `DETECTION_COVERAGE.md`, `KIRO_USAGE.md` section "Lantern traps workflow run" with the AWS verification list.
- Required WriteOnly test: `test/decoys/trap-rule.test.ts` ("REQUIRED: a trail that logs only write management events (WriteOnly) rejects the secret decoy"). Passes.

## Results (final run)
| Check | Result |
| --- | --- |
| `npm test` | passed: engine 103 files / 1716 tests, theme 11, action 71, cli 165, web 25 files / 326 |
| `npm run test:engine` | 103 files passed (run before the new performance test was added; the file adds 3 tests, run alone: pass) |
| `npm run lint` | clean, all workspaces, exit 0 |
| Playwright (`npm run test:e2e -w apps/web`) | 63 passed |
| Property tests (`decoys.properties.test.ts`, 3 separate runs) | all passed; seeds 2006103387, 370291042, 450601037 |
| 500-resource performance, existing detection test | passed (under 3 s) |
| 500-resource performance with and without a decoy, 5 stage 1 suggestions with the scan | new `test/decoys/performance.test.ts`, 3 tests passed in 0.62 s total (budget 3 s each) |
| secret scan (`npm run secret-scan`) | no real-looking secrets; the generated-patch literal-secret test (`decoy-secret.test.ts`) passed |
| wording tests (web `wording.test.ts`, `decoy.test.tsx`) | 76 passed |
`graph.properties.test.ts` passed inside the full runs (no timeout).

## Checks against the start HEAD
- No house `main.tf` or `plan.json` changed since `b98c258`.
- Non-`decoySuggestions` fields of all three keys equal `b98c258`: Manor and Asylum identical; Possessed Lab identical except one appended note (allowed by the frozen-key rule).
- Manor and Asylum list no suggestion; Lab lists one (`ready`).
- `apps/web/tsconfig.json` untouched by the e2e build. Only the unrelated `.agents/tasks/maze-ascii/*` files are modified, never staged.

## Differences from the design
Full list in `run-log.md` and `docs/KIRO_USAGE.md`. Main ones:
- New `rejected` proposal status with reasons; new reason `already-covered` (user decision, option a).
- `SourceError` severity `info` and `code`; new warning codes `DECOY_EDGE`, `DECOY_PIN`, `BLIND_DECOY`; `RawResource.providerVersion`.
- `summarize` counts real edges only (holder to decoy edge appears in the `decoy` block).
- Maze: `Maze.replay` is the first listed path through a holder room when the top path passes none (P2 in the lab); a decoy is not a room; the model uses the word decoy.
- Analyst view: approved decoy shows a row, not a before/after card; "Nobody is subscribed yet" from the empty `alertEmail`.
- Property 25 reading accepted: every added edge ends at a decoy (an existing `*` on `*` role also reaches it).
- Three engine defects found by property tests and fixed (collision over all secrets, stage 1 touch step by the step rule, covered step).
- `apps/action/dist/index.js` and 13 CLI golden files regenerated (additive).
- The performance test for decoys did not exist; added at task 15 (the only new test file of this phase). It runs five proposals for the one real residual step of the lab, since the lab has only one.

## Optional tasks not done
- Task 16: decoy bucket with scoped selector and property 29.
- Task 17: decoy access key.
- Task 18: CLI listing of decoy suggestions.

## Risks
- EventBridge delivery is best effort; the tool only says "alarm wired".
- The generated password is in Terraform state like any secret value; the tool never uses it.
- The rule `state` argument needs AWS provider 5.27.0 or later (`provider-too-old` rejects a plan that allows older).
- A decoy secret is only seen where a trail records management events (read) for its Region; account id and Region come from the plan or are asked for.
- Not verified against AWS docs: use of a decoy access key (kind stays unbuilt), `ListObjectsV2` on a standard bucket (bucket kind stays unbuilt). Empty-bucket caveats belong to the optional bucket kind.
- Lab replay for the lantern uses P2, not the top path P1 (stated in the maze notice).
- The first perf numbers come from a synthetic filler plan (S3 buckets), not a real 500-resource Terraform plan.
