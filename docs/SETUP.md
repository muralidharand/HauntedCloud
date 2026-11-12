# Day-one setup (do in this order)

## 1. Add the starter kit to your private repo
Copy everything from this kit into the repo root, then:
```bash
git add .
git commit -m "chore: Kiro steering, hooks, MCP config and project docs"
git push
```

## 2. Add the license (so GitHub detects it)
GitHub → your repo → **Add file → Create new file** → name it `LICENSE` → click **Choose a license template** → pick one → commit.
- **AGPL-3.0** if you might build a startup on this (others who host a modified version must publish their code).
- **MIT** if you want maximum openness.
The license must show in the repo's **About** section before you submit.

## 3. Open the repo in Kiro IDE
- Kiro picks up `.kiro/steering/*` automatically. Check the Steering panel shows 7 files.
- Check the Hooks panel shows the 4 hooks. If Kiro reports the hook file as invalid, recreate them from `docs/HOOKS.md` in the panel.
- Check the MCP panel: `aws-docs` and `playwright` should connect. (`aws-docs` needs `uv` installed: `pip install uv` or see astral.sh/uv.) GitHub MCP is disabled until you add a token in Kiro's MCP settings — never commit a token.
- Optional: run **Generate Steering Docs** to let Kiro review/extend product.md, tech.md, structure.md (keep the facts; let it improve wording).

## 4. Create the first spec
Open `docs/SPEC_PROMPTS.md`, paste **Spec 1 — security-graph** into Kiro's spec mode, and walk through requirements → design → tasks. Execute tasks, committing after each one.

## 5. Every day
- Small commits (timeline proof).
- 3–5 lines in `docs/KIRO_USAGE.md`.
- Screenshot anything cool (hooks firing, a spec catching a bug, the maze) for the video and blog.

Spec 1: Kiro asked 3 clarifying questions in requirements; I corrected the sensitivity restriction and replaced flat weights with a per-kind table before any code was written

## Optional: Terraform for the haunted-house fixtures
Terraform (version `>= 1.9.0, < 2.0.0`, tested with 1.17.2) is only needed to regenerate or validate the fixtures. It is not needed to run the app or the tests, because the generated `plan.json` files are committed.
- `npm run fixtures:validate` runs `terraform init -backend=false` and `terraform validate` for each house in a temporary copy.
- `npm run fixtures:plan` regenerates each `plan.json` with an offline `terraform plan` (fake credentials, no calls to AWS) and `terraform show -json`. It never runs `apply`.
- If `terraform` is not on your PATH, set `TERRAFORM_BIN` to the executable.
## Before Dec 3 (go public)
- [ ] Make the repo public
- [ ] LICENSE visible in About
- [ ] `.kiro/` present at the root, not gitignored
- [ ] README has live demo URL and video link
- [ ] Remove anything sensitive; run `npm run secret-scan`
