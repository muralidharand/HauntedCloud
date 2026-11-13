# 🎃 HauntedCloud — The Attack-Path Maze

**Your cloud, through an attacker's eyes. Find the haunted door, follow the ghost, seal the path.**

HauntedCloud turns real cloud infrastructure (Terraform, CloudFormation, IAM JSON) into a playable haunted maze. Every room is a real resource, every corridor a real permission or network path. It finds where an attacker gets in, traces the routes to your most sensitive data, shows how far the damage spreads, and proposes a verified one-click Terraform fix.

> Built with [Kiro](https://kiro.dev) for **Kiroween 2026** — Category: **Frankenstein**

- **Live demo:** _coming soon_
- **Demo video (under 3 min):** _coming soon_
- **How Kiro was used:** [docs/KIRO_USAGE.md](docs/KIRO_USAGE.md)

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
npx haunted scan fixtures/haunted-houses/manor   # CLI (later spec)
```

## The analyst view (`apps/web`)
The first screen is the plain "lights on" view: pick a sample cloud or upload a Terraform `plan.json` and see the security graph (Cytoscape.js, rings by hop distance from the internet), node and edge details with evidence, counts, and the parser diagnostics. It runs entirely in the browser: no server, no network, no login, and uploads are processed in memory and never stored (files up to 20 MB). The security results come from `@hauntedcloud/engine`; the UI only displays them.

## Deploy to Vercel
The web app is a normal Next.js build with no server routes, so it deploys as static, edge-friendly output. The three sample clouds are bundled at build time from `fixtures/haunted-houses/*/plan.json`, so the deployed URL works with no setup and no environment variables.

1. Push the repository to GitHub and **Add New Project** in Vercel, importing the repository.
2. **Root Directory:** `apps/web`. Keep **Include source files outside of the Root Directory in the Build Step** turned on (the default); the build needs `packages/engine` and `fixtures/`.
3. Framework, install and build commands come from [`apps/web/vercel.json`](apps/web/vercel.json) (`framework: nextjs`, install `cd ../.. && npm install`, build `npm run build`). Output directory stays the default. Node.js 20 or newer.
4. **Deploy.** Redeploy by pushing to the connected branch, or use **Redeploy** on a deployment.

The build fails if a sample `plan.json` is missing, so a deployed site cannot silently lose a house. AWS Amplify can build the same app with the same commands and root, but only Vercel is configured here.

## Scan your own infrastructure
```bash
terraform plan -out plan.out
terraform show -json plan.out > plan.json
# upload plan.json in the web app, or:
npx haunted scan plan.json
```
Files are processed in your browser and never stored. HauntedCloud is read-only and never changes your cloud.

## Architecture
- `packages/engine` — TypeScript security engine: parsers → security graph → analyses (entry points, attack paths, blast radius, choke points, IAM escalation, toxic combinations, detection coverage) → remediation and validation.
- `apps/web` — Next.js + Phaser 3 maze + Cytoscape.js analyst view.
- `apps/cli` and `apps/action` — the same engine in your terminal and in pull requests.

## Safety
The Terraform in `fixtures/` is **intentionally vulnerable**, for analysis only. Never apply it. All keys in fixtures are fake.

## License
See [LICENSE](LICENSE).