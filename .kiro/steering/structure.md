---
inclusion: always
---

# Repository structure and conventions

Checked against the repository on 2026-11-26. Folders the first plan listed but that were never built are marked "not built".

```
hauntedcloud/
├── .kiro/                    # Kiro specs, steering, hooks, settings (see .kiro/README.md). NEVER gitignore
│   ├── specs/                # 12 specs: requirements.md, design.md, tasks.md each
│   ├── steering/             # always-on and fileMatch rules
│   ├── hooks/                # one JSON file per hook
│   └── settings/mcp.json     # aws-docs, playwright (github is configured but disabled)
├── .github/workflows/        # ci.yml (lint, tests, action dist check, secret scan), haunted-pr.yml (the demo PR check)
├── packages/
│   ├── engine/
│   │   ├── src/
│   │   │   ├── parsers/      # terraform-plan.ts (the only loader), map-and-link.ts, aws/ (type-map, mapper, linker, exposure, arn, logging-facts, decoy-facts), iam/ (policy, match, evaluate, trust, aws-managed)
│   │   │   ├── graph/        # model.ts, builder.ts, resource.ts, sensitivity.ts, weights.ts, findings.ts, serialize.ts, edges/*.ts
│   │   │   ├── analysis/     # basics.ts (entry points, crown jewels, hop distance), attack-paths.ts, k-shortest.ts, blast-radius.ts, choke-points.ts, min-cut.ts, fix-cost.ts
│   │   │   ├── scoring/      # risk.ts, constants.ts (the only place the numbers live)
│   │   │   ├── detection/    # log-source evaluators, mappings.ts (verified table), stealth, labels
│   │   │   ├── remediation/  # fixes/*.ts (one per generator; fixes/visibility, fixes/decoy), text/ (diff and snippet renderers), propose.ts, validate.ts, apply.ts, rescan.ts
│   │   │   ├── decoys/       # decoy recognition, placement, proof, alert route
│   │   │   ├── diff/         # new and closed paths between two scans (for the CLI and the PR bot)
│   │   │   ├── report/       # markdown, Mermaid, SARIF and comment renderers
│   │   │   ├── scan.ts       # scan(input) -> ScanResult
│   │   │   └── index.ts      # the public API
│   │   ├── test/             # mirrors src (analysis, decoys, detection, diff, fixtures, graph, parsers, properties, remediation, report)
│   │   └── scripts/          # snapshots.ts, test-rules.mjs, house-answers.ts
│   └── theme/                # src/theme.ts: THEME, the one mapping from security terms to Halloween words; vocabulary.ts for the reports
├── apps/
│   ├── web/                  # Next.js: src/game/ (Phaser maze: model/, render/, ui/, testing/), src/analyst/ (Cytoscape view, panels), src/app/, e2e/ (Playwright), scripts/ (perf, mutation, e2e server, GIF frames)
│   ├── cli/                  # `haunted scan` and `haunted diff`; scripts/build.mjs, goldens.mjs; test/ with golden files
│   └── action/               # GitHub Action: src/, action.yml, dist/ (committed bundle, checked in CI), test/
├── fixtures/
│   └── haunted-houses/
│       ├── manor/            # easy: main.tf, plan.json, expected.json, README.md
│       ├── asylum/           # medium
│       ├── possessed-lab/    # hard
│       └── expected.schema.json
├── scripts/                  # secret-scan.mjs, related-tests.mjs (the engine test hook), fixtures-plan.mjs, fixtures-validate.mjs, demo-pr.mjs, gen-aws-managed.mjs, lib/
├── docs/                     # KIRO_USAGE.md, SPEC_PROMPTS.md, HOOKS.md, ATTACK_PATHS.md, BLAST_RADIUS.md, REMEDIATION.md, DETECTION_COVERAGE.md, LANTERN_TRAPS.md, PR_BOT.md, PLAY_GUIDE.md, PLAYTEST_NOTES.md, DEPLOY.md, SETUP.md, media/ (README GIFs and screenshots)
└── .agents/tasks/            # run logs, final reports and review files of the workflow runs (a record, not product code)
```

Not built from the first plan: `parsers/terraform-hcl.ts`, `parsers/cloudformation.ts`, `parsers/iam.ts`, `analysis/escalation.ts`, `analysis/toxic.ts`, `analysis/detection.ts` (detection is its own folder), the `rules/` folder and `docs/rules.md`. IAM escalation shows up as `pass-role` and `assume` edges and the `iam:admin-equivalent` finding, not as a rule catalog. The `escalate` edge kind exists in the model, but no Terraform derivation emits it.

## Naming
- Files: kebab-case. Types and classes: PascalCase. Functions and variables: camelCase.
- Rule IDs `HC-<DOMAIN>-<NNN>` (domains NET, IAM, DATA, WORK, AI, SEC, LOG) were planned for rule files that were not built. Findings use plain ids instead: `iam:admin-equivalent`, `net:admin-port-open:<port>`, `net:all-ports-open`, `net:service-port-open`, `vuln:<id>`. Fix cost rules are `FC-1` to `FC-15` (`analysis/fix-cost.ts`).
- Halloween names appear ONLY in the UI layer and docs. Engine code uses plain security terms (`entryPoint`, `attackPath`, `blastRadius`, `decoy`), never `hauntedDoor`, `ghostTrail` or `lantern`. The mapping lives in `packages/theme/src/theme.ts`, re-exported by `apps/web/src/game/theme.ts`. Tests fail if a themed word appears in engine code or in the game model.

## Imports
- `apps/*` import the engine only through `@hauntedcloud/engine` (its `index.ts`), never deep paths. `packages/theme` imports engine types only.
- The engine never imports from `apps/*` or `packages/theme`.
- The apps cannot import each other, so code the CLI and the action share (reports, diff, plan loading) lives in the engine.
- In `apps/web/src/game/`, `model/` imports nothing from `render/` or `ui/`; a test enforces it.

## Tests
- Engine tests mirror the source folder under `packages/engine/test/`; property tests are in `test/properties/`.
- Every new engine analysis gets unit tests and at least one fast-check property.
- Answer keys in `fixtures/haunted-houses/*/expected.json` are the contract. A test fails rather than letting a key be edited to match the code; `npm run snapshots` rewrites only `entryPoints`, `crownJewels` and `attackPaths`.

## Rule files (planned, not built)
The first plan said every rule file exports `id`, `title`, `severity`, `domain`, `mitre`, `cis`, `check(graph)` and `fix?(finding)`, with a test in `packages/engine/test/rules/`. No rule file exists. Fix generators (`remediation/fixes/<id>.ts`) follow the contract in `remediation.md`, and `security-rules.md` holds the fix cost rubric.
