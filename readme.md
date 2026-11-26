# 🎃 HauntedCloud — The Attack-Path Maze

**Your cloud, through an attacker's eyes. Find the haunted door, follow the ghost, seal the path.**

HauntedCloud turns real cloud infrastructure (a Terraform plan, AWS resources) into a playable haunted maze. Every room is a real resource, every corridor a real permission or network path. It finds where an attacker gets in, traces the routes to your most sensitive data, shows how far the damage spreads, and proposes a verified one-click Terraform fix.

> Built with [Kiro](https://kiro.dev) for **Kiroween 2026** — Category: **Frankenstein**

- **Live demo:** <URL>
<!-- TODO: replace <URL> with the deployed Vercel URL (steps in docs/DEPLOY.md) before submitting. -->
- **Demo video (under 3 min):** <URL>
<!-- TODO: replace <URL> with the demo video link before submitting. -->
- **How Kiro built this:** [.kiro/README.md](.kiro/README.md) (a three-minute map of the specs, steering, hooks and MCP use). The full story is in [docs/KIRO_USAGE.md](docs/KIRO_USAGE.md).

---

## Why
Cloud breaches rarely come from one bug. They come from chains: an exposed endpoint, plus an over-privileged role, plus a reachable data store. Scanners list hundreds of separate findings. HauntedCloud shows which ones connect into a real path to your data, and the single fix that breaks it.

## What it does
| In the maze | What it really is |
| --- | --- |
| 🚪 Haunted door | Internet-facing entry point |
| 👻 Ghost trail | Attack path, ranked by risk |
| 🎃 Golden pumpkin | Crown jewel (customer data, secrets, prod DB) |
| 🌫️ Red fog | Blast radius after a compromise |
| 🗝️ Cursed key | IAM privilege escalation |
| 🌉 Bottleneck bridge | Choke point: one fix closes many paths |
| 🧄 Garlic ward | Applied, verified fix |
| 🫥 Invisible ghost | Attack step your logs would not see |
| 🏮 Jack-o'-lantern | Honeytoken / decoy trap |

**The loop:** Detect → Trace → Defend → Validate. Every fix is a Terraform diff you review and approve; HauntedCloud re-scans and proves the path is closed.

## Screenshots

A first run of the Manor: the intro, the coach marks, a walk to the role (the skeleton key flies to the key ring), the win, and "Now seal it" opening the cheapest fix.

![A first Manor run, from the intro to "Now seal it"](docs/media/manor-run.gif)

The Asylum fix: a win with the cursed key, then Check and Approve. The ward drops onto the PassRole corridor, the numbers count down from 2 paths to 0, and Reset brings the maze back.

![The Asylum fix approved and reset](docs/media/asylum-fix.gif)
## Try it in one click
Open the live demo and pick a built-in haunted house. No login, no cloud account:
- **The Manor** (easy): public server with an over-privileged role reaches customer data.
- **The Asylum** (medium): unauthenticated function → privilege escalation → production database.
- **The Possessed Lab** (hard): AI agent, vulnerable container and CI/CD trust paths.

## Run locally
```bash
npm install
npm run dev        # web app at http://localhost:3000 (the analyst view)
npm test           # unit + property-based tests (engine and web)
npm run test:e2e   # Playwright smoke tests (first run: npx playwright install chromium)
npm run build      # production build of the web app
npm run build:cli && node apps/cli/dist/haunted.js scan fixtures/haunted-houses/manor/plan.json   # CLI
```

## The analyst view (`apps/web`)
The first screen is the plain "lights on" view: pick a sample cloud or upload a Terraform `plan.json` and see the security graph (Cytoscape.js, rings by hop distance from the internet), node and edge details with evidence, counts, and the parser diagnostics. It runs entirely in the browser: no server, no network, no login, and uploads are processed in memory and never stored (files up to 20 MB). The security results come from `@hauntedcloud/engine`; the UI only displays them.

## Deploy to Vercel
The web app is a normal Next.js build with no server routes, so it deploys as static, edge-friendly output. The three sample clouds are bundled at build time from `fixtures/haunted-houses/*/plan.json`, so the deployed URL works with no setup and no environment variables.

Short version: import the repository in Vercel, set **Root Directory** to `apps/web` (keep "Include source files outside of the Root Directory in the Build Step" on), set Node.js to 22.x, add no environment variables, and deploy. Install and build commands come from [`apps/web/vercel.json`](apps/web/vercel.json) (`cd ../.. && npm ci`, `npm run build`). The exact steps, the checks to run on the deployed URL, and what differs from a local run are in [docs/DEPLOY.md](docs/DEPLOY.md).
The build fails if a sample `plan.json` is missing, so a deployed site cannot silently lose a house. AWS Amplify can build the same app with the same commands and root, but only Vercel is configured here.

## Scan your own infrastructure
```bash
terraform plan -out plan.out
terraform show -json plan.out > plan.json
# upload plan.json in the web app, or:
npm run build:cli && node apps/cli/dist/haunted.js scan plan.json --tf ./infra   # --tf is optional: it turns fixes into diffs
```
Files are processed in your browser and never stored. HauntedCloud is read-only and never changes your cloud.

## In your terminal and on every pull request
The same engine runs as a CLI and as a GitHub Action. Both are read-only: no Terraform run, no cloud credentials, no secret values in the output.
```bash
npm run build:cli
node apps/cli/dist/haunted.js scan plan.json --tf ./infra          # entry points, paths, fixes (--json, --markdown, --sarif)
node apps/cli/dist/haunted.js diff --base base.json --head head.json  # what a change opens or closes; exits 1 on a new path
```
`apps/action` keeps one sticky pull request comment (summary, table, Mermaid diagram, suggested fixes) up to date on every push. See [docs/PR_BOT.md](docs/PR_BOT.md) for a complete workflow, how to generate `plan.json` in CI, fork PRs, optional SARIF upload and the demo (`node scripts/demo-pr.mjs`).
## Architecture
- `packages/engine` — TypeScript security engine: Terraform plan parser → security graph → analyses → remediation and validation. The analyses are: entry points, ranked attack paths with a risk score, blast radius (and "what if this key leaks?"), choke points and the minimal fix set, PassRole and admin-equivalent privilege escalation (as graph edges and findings), detection coverage (which steps your logs would record) and decoys (honeytokens with a proven alarm). Fixes are generated as Terraform diffs, and a re-scan proves each one.
- `packages/theme` — the one table that maps security terms to the Halloween words.
- `apps/web` — Next.js + Phaser 3 maze + Cytoscape.js analyst view.
- `apps/cli` and `apps/action` — the same engine in your terminal and in pull requests.

## Roadmap
Not built yet:
- More inputs: CloudFormation, raw HCL and IAM JSON. Today the input is a Terraform plan JSON (`terraform show -json`); `.tf` files are read only to write fixes as diffs.
- A live, read-only AWS scan (a `SecurityAudit` or `ViewOnlyAccess` role, never write access).
- A rule catalog with a MITRE ATT&CK and CIS AWS mapping per rule, and a catalog of IAM escalation techniques beyond PassRole.
- Exorcist mode in the maze (place a limited budget of wards to seal every path).
- An AI narrator (Amazon Bedrock) that explains findings in plain language. Detection, paths, scores and fixes would stay deterministic code; today all text is templated.

## Safety
The Terraform in `fixtures/` is **intentionally vulnerable**, for analysis only. Never apply it. All keys in fixtures are fake.

## License
See [LICENSE](LICENSE).
