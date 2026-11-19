---
inclusion: always
---

# Repository structure and conventions

```
hauntedcloud/
├── .kiro/                    # Kiro specs, steering, hooks, settings — NEVER gitignore
├── packages/
│   └── engine/
│       └── src/
│           ├── parsers/      # terraform-plan.ts, terraform-hcl.ts, cloudformation.ts, iam.ts
│           ├── graph/        # model.ts (types), builder.ts, edges/*.ts
│           ├── analysis/     # entry-points.ts, attack-paths.ts, blast-radius.ts, choke-points.ts, escalation.ts, toxic.ts, detection.ts
│           ├── rules/        # one file per rule: <domain>-<short-name>.ts
│           ├── scoring/      # risk.ts
│           ├── remediation/  # fixes/*.ts (one per fix type), apply.ts, validate.ts
│           └── index.ts      # public API: scan(input) -> ScanResult
├── apps/
│   ├── web/                  # Next.js; game code in src/game/, analyst view in src/analyst/
│   ├── cli/
│   └── action/
├── fixtures/
│   └── haunted-houses/
│       ├── manor/            # easy: main.tf, plan.json, expected.json, README.md
│       ├── asylum/           # medium
│       └── possessed-lab/    # hard
└── docs/                     # KIRO_USAGE.md, SPEC_PROMPTS.md, HOOKS.md, rule catalog
```

## Naming
- Files: kebab-case. Types and classes: PascalCase. Functions and variables: camelCase.
- Rule IDs: `HC-<DOMAIN>-<NNN>`, e.g. `HC-NET-001`, `HC-IAM-004`, `HC-DATA-002`, `HC-AI-001`. Domains: NET, IAM, DATA, WORK, AI, SEC (secrets), LOG (detection).
- Halloween names appear ONLY in the UI layer and docs. Engine code uses plain security terms (`entryPoint`, `attackPath`, `blastRadius`), never `hauntedDoor` or `ghostTrail`. The mapping lives in `packages/theme/src/theme.ts` (re-exported by `apps/web/src/game/theme.ts`).

## Imports
- `apps/*` import the engine only through `@hauntedcloud/engine` (its `index.ts`), never deep paths.
- The engine never imports from `apps/*`.

## Every rule file exports
- `id`, `title`, `severity` (low | medium | high | critical), `domain`, `mitre` (ATT&CK technique ID or empty), `cis` (CIS AWS control ID or empty), `check(graph) => Finding[]`, and `fix?(finding) => TerraformPatch`.
- A matching test in `packages/engine/test/rules/<same-name>.test.ts`.
