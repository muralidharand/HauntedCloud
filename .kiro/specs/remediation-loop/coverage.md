# Requirement coverage (task 9.1)

State at the end of the implementation run. "Test" names the file under `packages/engine/test/` (engine) or `apps/web/` (web). Status: **covered** (a passing test checks it), **partly** (some criteria are tested, the rest are named), **not done** (an optional task that was not built), **changed** (the requirement was changed with the user's approval and the test follows the new text).

Final runs: engine 59 files, 1287 tests, all passing, lint clean (the full run also reports one vitest worker RPC timeout, "Timeout calling onTaskUpdate", caused by the slow `graph.properties.test.ts`; that file is unchanged and takes the same 62 s at HEAD; the suite without it runs clean in 24 s); web unit 8 files, 183 tests, lint clean; Playwright 36 tests (32 earlier specs, 4 for this spec). The property tests of `remediation-text.properties.test.ts` ran 5 times with random seeds.

| Req | Topic | Status | Where |
| --- | --- | --- | --- |
| 1.1, 1.2 | One module per generator, pure, the minimum set | covered | `remediation/fixes/*.ts`; `generators*.test.ts`, `fixes.test.ts`. HTTP API routes and launch templates are not parsed by the engine, so those two targets are not handled (steering table says so) |
| 1.3 | Change only what is needed | covered | statement-level ops (`fixes.test.ts`, `generators.test.ts`); egress and other rules untouched (`generators-more.test.ts`); noise property (outside the block unchanged) |
| 1.4 | Never delete, remove or flip, or widen | covered | `apply.ts` op rules (`fixes.test.ts` "refuses ops that break the rules"); `boundaries.test.ts` (no delete op); single-fix checks report no added edge (`choke-points-fixes.test.ts`) |
| 1.5, 1.6 | Every FC rule generated or guidance; table equals code | covered | `generators-more.test.ts` "generator coverage" |
| 1.7 | Parameters declared, placeholders | covered | `parameters.test.ts`, `generators-more.test.ts` (`<OFFICE_CIDR>`, `<OFFICE_IPV6_CIDR>`), `text.test.ts` (`<REPO_OWNER>/<REPO_NAME>`) |
| 1.8 | PassRole split keeps other actions | covered (model); text editor not done | `fixes.test.ts` (ops, patched model, re-scan keeps the CreateFunction edge, Condition copied, `iam:*` not splittable). The split is shown as a snippet: task 4.6 not done |
| 1.9 | Unit test per generator incl. near miss and idempotence | covered | `generators*.test.ts`, `fixes.test.ts` |
| 2.1 to 2.4 | Kinds, validators, rejection, needs-parameters | covered | `parameters.test.ts`, web `fix.test.tsx` (error shown, check blocked) |
| 2.5, 2.6 | Suggestions from the plan, prefilled once, marked; safety rule | covered | `generators.test.ts` "the suggestion safety rule" (state buckets by name, tag, address; prod; pii; two choices), `houses-remediation.test.ts` |
| 2.7 | Values not stored or logged | covered by design | values live in React state only; `boundaries.test.ts` forbids network and file APIs in remediation code |
| 3.1 to 3.4 | Edge sources side map, graph unchanged | covered | `sources.test.ts`; parser snapshots changed only by the two fixture additions |
| 3.3 (full list) | Every listed edge of every house has a source | partly | the edges every generator needs are tested; the house-wide list test (task 1.5) not done |
| 3.5 | Deterministic, no measurable cost | partly | determinism tested (`sources.test.ts`); no timing test (task 1.5) |
| 3.6 | No source gives residual `no-source` | covered | `propose.ts`; managed AWS policy statements are `unsourced` |
| 4.1, 4.2, 4.3, 4.4, 4.5, 4.6 | Selections, proposals, residual, ids, cheap re-propose, order independence | covered | `generators.test.ts`, `houses-remediation.test.ts`, `schemas.test.ts` |
| 4.7 | Unknown selection throws; finding selections | partly | unknown key throws (`generators.test.ts`); `finding` selections not done (task 10.6) |
| 5.1 to 5.3 | Block locator, editors, fail closed | covered | `text.test.ts`, noise property |
| 5.4 | Unified diff that applies | covered | test-side applier in every diff test |
| 5.5, 5.6 | Diff only when safe; snippet with reason | covered | `text.test.ts` (module, indexed, ambiguous, not-found, no-value), `generators-more.test.ts` (standalone rule not in main.tf) |
| 5.7 to 5.9 | Values from known sources, same model, no throws | covered | `text.test.ts` "the text and the patched model agree", `render.ts` catches editor errors |
| 5.10 | Demo gate | covered | gate passed (tasks.md 4.5); `text.test.ts` "asylum demo fix", off-by-one refused |
| 6.1 to 6.4 | Validation by reachability; flags; required access | covered | `fixes.test.ts`, `houses-remediation.test.ts` |
| 6.5, 6.5a | Override; approval needs a current check | covered | `fixes.test.ts` "approval needs a validation of the exact final plan"; web `fix.test.tsx`; Playwright |
| 6.6 to 6.8 | No-op, deterministic, invalid-patch | covered | `fixes.test.ts` |
| 6.9 | Within the 3 s budget on 500 resources | not done | task 10.9. Note: the machine was about 2x slower at the end of the run (the untouched `graph.properties.test.ts` took 62 s at HEAD as well), so a timing test written now would need its own baseline |
| 7.1 | Fix all, combined check; per-proposal on request | covered | `houses-remediation.test.ts`; `choke-points-fixes.test.ts` (perProposal) |
| 7.2 | Duplicates once, conflicts block | covered | `propose.ts` dedupe and conflicts; `fixes.test.ts` (conflict path via invalid patch) |
| 7.3 to 7.5 | Residual reported, no false "closed", deterministic diff | covered | `houses-remediation.test.ts`, web `fix.test.tsx`, Playwright (lab) |
| 8.1 to 8.3 | Public API, browser-safe, nothing applied | covered | `api.test.ts`, `boundaries.test.ts` |
| 8.4 | Ops checked over every fixture; no single fix adds an edge or opens a route | covered | `choke-points-fixes.test.ts` |
| 8.5 | `.tf` uploads in memory, size limit | not done | task 7.6 (no `.tf` upload yet; houses bundle `main.tf`) |
| 8.6 | Patch header; fixtures never written | covered | `text.test.ts` (header), tests only read fixtures |
| 9 | Property suite (12 to 16 on generated clouds) | partly | text-layer property only (`remediation-text.properties.test.ts`). Properties 12 to 16 are covered by example tests on the houses, not by generated clouds: task 10.8 not done |
| 10.1 to 10.6 | Haunted houses | covered | `houses-remediation.test.ts`, `choke-points-fixes.test.ts` (every key choke point: closes its listed paths or is residual) |
| 11.1 to 11.6 | Analyst view: Fix tab, viewer, inputs, check and approve, card, removed edges, download | covered | web `fix.test.tsx`, `state.test.ts`, `tokens.test.ts`; Playwright |
| 11.7 | No security logic in the UI | partly | the existing traversal and wording tests cover the new files; the extra static check (task 7.7) not done |
| 11.8 | `.tf` beside an uploaded plan | not done | task 7.6; an uploaded plan has every fix as a snippet |
| 11.9, 11.10 | Text only; keyboard and contrast | partly | markup-as-text tests (`fix.test.tsx`); labelled inputs, `aria-describedby`, alerts. No keyboard-only Playwright run of the Fix tab |
| 12.1 to 12.5 | Playwright | covered, 12.4 changed | `e2e/remediation.spec.ts`. 12.4: the admin-role PassRole value is not flagged by the engine (no new node becomes reachable), so the flagged scenario is the Manor required-access break |
| 13.1 to 13.5 | Steering and docs | covered | `remediation.md`, `security-rules.md`, `game-design.md`, `docs/REMEDIATION.md`; wording test |

## Not verified by a test
- Visual check of the dashed, faded removed edges (only the class count is tested through the e2e hook).
- The narrow-screen layout of the Fix tab (bottom sheet).
- Validation timing on a 500-resource plan (6.9).
