# cli-and-pr-bot: final report

## What was built, per top-level task
1. Spike: workspaces, pinned versions, action bundling, SARIF schema.
2. Engine `loadPlanScan` (plan to scan pipeline); the web app calls it.
3. Engine: severity (critical/high per security-rules.md), step rule, `diffScans`, fail evaluation.
4. Engine: report renderers (human, markdown, SARIF, Mermaid).
5. `packages/theme`: shared themed vocabulary and game mapping, used by apps/web and apps/action; engine stays plain.
6. CLI `haunted scan` (formats, `--fail-on`, `--min-risk` with hidden-path notice, `--tf`).
7. CLI `haunted diff`.
8. CLI goldens (three houses, every format, demo diff), exit codes, `--watch`, built-binary smoke test, no-secrets test.
9. GitHub Action (bundled `apps/action/dist`, sticky comment, optional SARIF, dry-run mode).
10. `docs/PR_BOT.md`.
11. `scripts/demo-pr.mjs`, demo golden, `.github/workflows/haunted-pr.yml`.
12. Repository checks: dist rebuild check in CI, root scripts, secret-scan over `apps/action/dist` and `demo/`, README and KIRO_USAGE.
13. This final checkpoint.

## Results (13.1)
| Check | Result |
| --- | --- |
| `npm test` | pass. engine 1559, theme 10, action 71, cli 165, web 305 tests |
| `npm run test:e2e` | pass, 61 Playwright tests |
| `npm run lint` | pass (eslint and tsc in all five workspaces) |
| `npm run secret-scan` | pass, no real-looking secrets |
| Dist check | `npm run build -w apps/action` then `git diff --exit-code apps/action/dist`: no diff. The Vitest dist test is inside the action's 71 tests and passed |
| Goldens | `npm run goldens` wrote 52 files, working tree unchanged (includes the demo diff case) |
| `git diff --stat 4ad2d39 -- fixtures packages/engine/test/snapshots` | empty (4ad2d39 is the commit before this run's first commit) |
| `git status` | clean |

Flake seen once: in the first `npm test` run, `apps/web/src/game/model/layout.test.ts` "crossings > dense graphs make routes cross" hit its 5 s timeout (5025 ms) while the machine was loaded. Alone it takes 2.8 to 3.4 s. It passed in every later full run. This spec did not touch that file or the layout code. I did not change the test. Consider raising its timeout separately.

## Demo walkthrough (13.2, scratch clone in %TEMP%, now deleted)
- `node scripts/demo-pr.mjs` stopped with "terraform was not found on the PATH" (Terraform is not installed on this machine). I used `node scripts/demo-pr.mjs --handwritten`, the documented fallback: the plan.json is hand-patched, with the provenance note in the demo README. It created `demo/asylum-extra-door` in the scratch clone only.
- `haunted diff --base fixtures/haunted-houses/asylum/plan.json --head demo/asylum-extra-door/plan.json`: "opens 1 new entry point and 2 new attack paths", both critical (risk 82 and 80), exit code 1. The new door is `aws_lambda_function_url.live`.
- Action in dry-run mode (`HAUNTEDCLOUD_DRY_RUN=1`, same plans, tf dir `demo/asylum-extra-door`, fail-on `new-path`): outputs new-paths=2, closed-paths=0, new-entry-points=1, critical=2, failed=true, exit 1.

Rendered comment (stdout of the action):

````markdown
<!-- hauntedcloud-pr-bot:v1 -->
## Attack path check
This PR opens 1 new haunted door and 2 new ghost trails.
| | Severity | Risk | Path | Detection |
|---|---|---|---|---|
| New | critical | 82 | internet → aws_lambda_function_url.live → aws_lambda_function.api → aws_iam_role.fn → aws_iam_role.admin → aws_secretsmanager_secret.db_password → aws_db_instance.customers | first seen at step 5 of 6 |
| New | critical | 80 | internet → aws_lambda_function_url.live → aws_lambda_function.api → aws_iam_role.fn → aws_iam_role.admin → aws_secretsmanager_secret.db_password | first seen at step 5 of 5 |

(mermaid flowchart LR: internet -invoke-> aws_lambda_function_url.live -invoke-> aws_lambda_function.api
 -runs-as-> aws_iam_role.fn -pass-role-> aws_iam_role.admin -read-> aws_secretsmanager_secret.db_password
 -credential-> aws_db_instance.customers; internet styled as door, the secret and the database as jewels)

### Suggested fixes
- Fix this PR's change: set authorization_type = "AWS_IAM" on aws_lambda_function_url.live
  (diff against demo/asylum-extra-door/main.tf, "NONE" to "AWS_IAM")
- Existing risk on this route: limit iam:PassRole in aws_iam_role_policy.fn_escalate to
  arn:aws:iam::123456789012:role/asylum-fn-role instead of *
````

The real comment contains the full Mermaid block and both diffs inside `<details>` sections; the golden `apps/cli/test/golden` demo diff case and the action snapshots hold the exact text.

## Deviations from the spec
- Demo plan.json on the walkthrough came from the `--handwritten` fallback because Terraform is not installed here. In CI the workflow generates it with Terraform offline. If you install Terraform before running the script, it generates the plan itself.
- Task 13.3 (ask whether to push) is replaced by this report and the stop.
- The tasks.md checkboxes for 13.1 and 13.2 were already ticked by an earlier commit; they are now backed by the runs above.
- One extra review round after task 9 produced the commits "review report after task 9" and "review changes after task 9". The history also has two commits named "feat: demo-pr script, demo golden..." (same subject) and a few chore/docs commits, so it is one commit per top-level task plus those extras, not strictly one per task.

## Commands for you (nothing was pushed, no demo branch exists in your checkout, no PR was opened)
From a clean tree on the branch you want the PR to target (`dev` here):

```bash
node scripts/demo-pr.mjs            # creates and checks out demo/asylum-extra-door (needs terraform on PATH, or add --handwritten)
git checkout demo/asylum-extra-door # already checked out by the script; shown for clarity
git push -u origin demo/asylum-extra-door
gh pr create --base dev --head demo/asylum-extra-door --title "Demo: asylum with one extra haunted door" --body "Demo PR for the HauntedCloud attack path bot. Never merge."
```

Then wait for the "Attack path check" workflow: it should post one sticky comment and fail the check (`fail-on: new-path`). Close the PR without merging after the screenshots.
