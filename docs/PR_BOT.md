# PR bot: attack paths a Terraform change opens or closes

The `apps/action` GitHub Action compares two Terraform plans (`plan.json` before and after a change) and keeps ONE sticky pull request comment up to date: a summary line, a table of new and closed attack paths, a Mermaid diagram of the new paths, and suggested fixes. The same engine runs in your terminal as `haunted diff` (see `apps/cli`).

The action is read-only. It never runs Terraform, never needs AWS credentials, never prints secret values, and makes one kind of network call: the GitHub comment API. Your workflow produces the two plan files; the action only reads them.

## What the comment looks like

- A summary line, for example "This PR opens 1 new haunted door and 2 new ghost trails." (`theme: plain` gives "entry point" and "attack path").
- "New crown jewels at risk: ..." when the change newly exposes a data store or secret.
- A table of new and closed paths (severity, risk, path as Terraform addresses, "first seen at step N of M").
- A Mermaid diagram of the new paths (GitHub renders it).
- Suggested fixes, collapsed. "Fix this PR's change" is a fix on a step the change added that closes all the new paths. "Existing risk on this route" is the minimal fix set for what remains. When no such fix exists, only the minimal fix set is shown.

The first line of the comment is the marker `<!-- hauntedcloud-pr-bot:v1 -->`. The action finds its comment by this marker (never by author or position), updates it on every push, and never posts a second one.

## Quick start

```yaml
name: Attack path check
on:
  pull_request:
    paths: ['**/*.tf']
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: attack-paths-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  attack-paths:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4              # the head, in the workspace root
        with:
          persist-credentials: false
      - uses: actions/checkout@v4              # the base, in base/
        with:
          ref: ${{ github.event.pull_request.base.sha }}
          path: base
          persist-credentials: false
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_wrapper: false
      # See "Generating plan.json in CI" below: this step writes base.json and head.json.
      - name: Plan base and head
        run: ./scripts/make-plans.sh
      - uses: <owner>/hauntedcloud/apps/action@v1
        with:
          base-plan: plans/base.json
          head-plan: plans/head.json
          tf-dir: infra
          fail-on: new-path
          comment: sticky
```

Replace `<owner>/hauntedcloud/apps/action@v1` with the repository and tag (or commit SHA) where you publish the action. Inside this repository the demo workflow uses `./base/apps/action`.

## Generating plan.json in CI

The action needs `terraform show -json` output of the base and the head. Your workflow creates it, offline where possible:

```bash
# For each side (base and head), inside the directory with the .tf files:
terraform init -backend=false -input=false
terraform plan -refresh=false -lock=false -input=false -out=plan.out
terraform show -json plan.out > plan.json
```

- Never run `terraform apply` in this workflow.
- `-backend=false` and `-refresh=false` keep the plan from reading remote state or your cloud. A configuration whose provider block cannot start without credentials needs the skip flags (`skip_credentials_validation`, `skip_requesting_account_id`, `skip_metadata_api_check`) and placeholder credentials in the environment (for example `AWS_ACCESS_KEY_ID=AKIAEXAMPLEHAUNTED01`, `AWS_EC2_METADATA_DISABLED=true`). Placeholders are enough: no cloud call is made.
- If your plan needs real data sources or remote state, use a read-only role through OIDC for the plan step only. The action step still gets no cloud credentials.
- `plan.json` contains values from your configuration. Keep it as a workflow file, never upload it as a public artifact. The action redacts secret values it reads and never prints them.

The demo workflow `.github/workflows/haunted-pr.yml` does exactly this with fake credentials. It is the only place that runs Terraform. The action never does.

## Offline variant (testing without Terraform)

You can try the whole flow with the committed fixture plans, with no Terraform and no network. Run the action's real code path locally in dry-run mode: it prints the comment body to stdout and makes no GitHub call.

```bash
npm run build -w apps/action
HAUNTEDCLOUD_DRY_RUN=1 \
INPUT_BASE_PLAN=fixtures/haunted-houses/manor/plan.json \
INPUT_HEAD_PLAN=fixtures/haunted-houses/asylum/plan.json \
INPUT_TF_DIR=fixtures/haunted-houses/asylum \
INPUT_FAIL_ON=new-path \
node apps/action/dist/index.js
```

In dry-run mode everything except the comment body goes to stderr, no job summary is written, and a failed `fail-on` sets exit code 1. The same comparison from the CLI (the manor and the asylum are two different clouds, so every asylum path is new here; on the demo branch use `demo/asylum-extra-door/plan.json` as the head to see just one new door):

```bash
node apps/cli/dist/haunted.js diff \
  --base fixtures/haunted-houses/manor/plan.json \
  --head fixtures/haunted-houses/asylum/plan.json \
  --tf fixtures/haunted-houses/asylum --markdown
```

In a workflow, the offline variant is the same job with `base-plan` and `head-plan` pointing at committed plan files:

```yaml
jobs:
  offline:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@v4
      - uses: ./apps/action
        with:
          base-plan: fixtures/haunted-houses/manor/plan.json
          head-plan: fixtures/haunted-houses/asylum/plan.json
          tf-dir: fixtures/haunted-houses/asylum
          comment: summary
          fail-on: never
          dry-run: 'false'
```

## Inputs

| Input | Required | Default | Meaning |
| --- | --- | --- | --- |
| `base-plan` | yes | | `plan.json` of the base. |
| `head-plan` | yes | | `plan.json` of the head. |
| `tf-dir` | no | | Directory with the head `.tf` files, relative to the repository root (so paths in diffs and SARIF are repository paths). Fixes become diffs, and SARIF results are located in these files. |
| `fail-on` | no | `new-path` | `new-path`, `critical`, `high` or `never`. |
| `min-risk` | no | none | Integer 0 to 100. Paths below it are not counted or shown. |
| `comment` | no | `sticky` | `sticky`, `summary` (job summary only) or `off`. |
| `sarif-output` | no | | Write a SARIF 2.1.0 file here. |
| `github-token` | no | `github.token` | Needs `pull-requests: write`. A read-only token falls back to the job summary. |
| `theme` | no | `haunted` | `haunted` or `plain` wording. |
| `dry-run` | no | | `true` prints the comment to stdout and makes no GitHub call. Also set by `HAUNTEDCLOUD_DRY_RUN=1`. |

## Outputs

`new-paths`, `closed-paths`, `new-entry-points`, `critical` (new critical paths), `failed` (`true` when the fail condition was met) and `sarif-file`.

## Severity, `--fail-on` and `--min-risk`

A path from the internet to a crown jewel is `critical` when every step is certain, and `high` when it exists only through a conditional step. The risk score never decides severity.

- `new-path`: fail when the change adds an attack path or newly exposes a crown jewel.
- `critical`: fail when a new path is critical.
- `high`: fail when any new path exists.
- `never`: never fail.

`min-risk` leaves paths with a lower risk score out of the count and out of the comment, the SARIF file and the CLI output, and each says how many were hidden, for example "3 paths below risk 40 not shown". It never changes severity. The step fails with exit code 1 when the fail condition is met, and with exit code 2 for bad input (a missing or invalid plan file, a bad option).

## Pull requests from forks

Use the `pull_request` event. On a fork PR the token is read-only, so the action cannot comment: it writes the same markdown to the job summary and still applies `fail-on`. It never fails because of a 403.

Do not use `pull_request_target` for this. That event runs with a write token and secrets in the context of the base branch, and it is unsafe to combine with checking out and processing code from the PR. The action only reads the files your workflow hands it and never runs them, but the workflow around it (Terraform plan of untrusted configuration) should not have elevated permissions either.

## Optional SARIF upload

The action can write a SARIF file with one result per new attack path. Each result is located at the first step with a known file and line (the other steps are related locations). When `tf-dir` is given and a step has no known line, the result is located at the start of that step's resource block. A path that cannot be located at all is left out of the file, and the job summary says why: code scanning needs a location.

```yaml
permissions:
  contents: read
  pull-requests: write
  security-events: write
steps:
  - uses: ./apps/action
    id: haunted
    with:
      base-plan: plans/base.json
      head-plan: plans/head.json
      tf-dir: infra
      sarif-output: haunted.sarif
  - uses: github/codeql-action/upload-sarif@v3
    if: always() && steps.haunted.outputs.sarif-file != ''
    with:
      sarif_file: ${{ steps.haunted.outputs.sarif-file }}
```

Uploading is optional and off by default. Code scanning needs GitHub Advanced Security on private repositories (it is free on public ones), and the upload needs `security-events: write`, which fork PRs do not get.

## The sticky comment and its limits

- One comment per pull request, found by the marker on its first line and updated on every push. If a run cannot post (no PR number, read-only token), the markdown goes to the job summary.
- The comment is at most 60000 characters (GitHub allows 65536). Over the limit, fix sections are cut first, then table rows (a line says how many are not shown), then the diagram, then the detection lines. The marker, heading and summary are never cut.
- The Mermaid diagram shows at most 5 paths and 30 nodes, and says when it was cut.
- Resource names are escaped in tables and diagrams, so a hostile name cannot break the comment.
- Paths are those the scan lists: the top 5 per crown jewel. A path outside that list is not named, so the report cannot call it new or closed.

## Keeping the bundled action current

`apps/action/dist/index.js` is committed. `apps/action/test/dist.test.ts` rebuilds it from `apps/action/src` and fails when the committed file differs, so run `npm run build -w apps/action` after changing the action or the engine and commit the result. CI runs the same check, and the secret scan covers the bundle.

## The demo

`scripts/demo-pr.mjs` creates the branch `demo/asylum-extra-door`: a copy of the asylum `main.tf` with one extra internet-facing resource (`aws_lambda_function_url.live`, a second unauthenticated URL). The files exist only on that branch. Open a pull request from it and the demo workflow posts the comment, with a failing check (`fail-on: new-path`). The demo PR is never merged.

```bash
node scripts/demo-pr.mjs               # needs Terraform on the PATH
node scripts/demo-pr.mjs --handwritten # without Terraform: patches the committed asylum plan, noted in the README
git push -u origin demo/asylum-extra-door   # your call: the script never pushes
```

The script refuses to run on a dirty working tree or when the branch exists. It runs Terraform only for `init`, `plan` and `show`, and never applies anything.
