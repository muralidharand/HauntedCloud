# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY

Demo head for the PR bot: the asylum (`BASE` = `asylum`) plus one extra internet-facing resource,
`aws_lambda_function_url.live` (a second unauthenticated URL on the asylum function). It opens 1 new entry point
and 2 new attack paths to the two crown jewels.

## plan.json provenance

`plan.json` is HAND-PATCHED, not produced by Terraform: Terraform was not installed when it was created.
It is the committed asylum `plan.json` with one `aws_lambda_function_url.live` entry added (copied from
`aws_lambda_function_url.api` with `qualifier = "live"`) in `planned_values`, `resource_changes` and `configuration`.
Regenerate it with real Terraform, offline and plan only (never apply), once `scripts/demo-pr.mjs` exists and Terraform is installed.
All values are fake.