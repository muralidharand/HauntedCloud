---
inclusion: always
---

# Product: HauntedCloud — The Attack-Path Maze

Status checked against the code on 2026-11-26. The sections "Built", "Deferred" and "Out of scope" are the record of what shipped.

## One-liner
Cloud attack-path analysis you can play. HauntedCloud turns cloud infrastructure (a Terraform plan) into a haunted maze, so users see their cloud through an attacker's eyes, then seal every path with a verified fix.

## Who it is for
- Primary: cloud and platform engineers who write Terraform and want to know "can an attacker reach our data?"
- Secondary: security teams triaging cloud risk; students learning cloud security.
- Hackathon judges: must be able to run it in one click with built-in sample clouds and no login.

## Problem
Cloud breaches rarely come from one bug. They come from chains: an exposed endpoint, plus an over-privileged role, plus a reachable data store. Scanners list hundreds of separate findings; teams cannot see which ones connect into a real path to sensitive data.

## Built
Input: a Terraform plan (`terraform show -json`), AWS resources only. Three bundled sample clouds (the haunted houses) work offline with no login. Uploads are processed in memory.

Core features:
1. Entry point detection ("haunted doors"): any node with an edge from the internet (load balancer, function URL, API gateway, public bucket or database, a CI role with a wildcard OIDC trust).
2. Attack path analysis ("ghost trails"): ranked k-shortest routes from entry points to crown jewels, each `certain` or `conditional`, with a 0 to 100 risk score (`risk-scoring.md`).
3. Blast radius ("red fog"): everything reachable from a node, with hop distance and summed sensitivity.
4. Crown jewel tagging ("golden pumpkin"): data and secret nodes with sensitivity 0.7 or more, plus manual pins.
5. Choke points ("bottleneck bridge") and the minimal fix set: the minimum-cost cut over the whole graph, with a fix cost rubric (FC-1 to FC-15) and declared required access.
6. Detect, Trace, Defend, Validate loop: eight fix generators produce a Terraform diff or snippet; validation re-scans the patched model and shows reachability before and after; approval needs a current check. Nothing is applied anywhere.
7. Maze game: the maze is generated from the security graph (Phaser 3). Haunt mode (play the attacker), ghost replay, cursed key, fog, minimap, start screen, tips and coach marks, reduced motion, optional sound, keyboard play.
8. Analyst view: the plain "lights on" graph (Cytoscape.js) with attack paths, blast radius, fix, detection and decoy panels, and diagnostics.

Differentiators:
- "Can your logs see the ghost?": per-step `logged` (CloudTrail management and data events, VPC flow logs, API Gateway access logs), a stealth score, labels, "first seen at step N", GuardDuty as a separate "may alert" row, and visibility fixes. The mapping table is verified against AWS documentation, and unknown stays `null`.
- "What if this key leaks?": leak simulation, the blast radius of an identity, a secret, or a node that holds a credential.
- Jack-o'-lantern traps: a decoy secret placed on a residual route, with the Terraform for the decoy and its alarm, and a proof that touching it is recorded and alerted.

Delivery surfaces:
- CLI: `haunted scan` and `haunted diff` (markdown, JSON, SARIF; exit codes for CI).
- GitHub Action / PR bot: one sticky comment with new paths, closed paths and suggested fixes, and optional SARIF upload.

## Deferred (not built)
- Other inputs: CloudFormation, raw HCL, IAM JSON (`get-account-authorization-details`). The README still names them as goals.
- A pattern catalog of IAM escalation techniques. The Terraform linker emits `pass-role`, `assume` and the `iam:admin-equivalent` finding; it never emits an `escalate` edge, so the "cursed key" is the admin-equivalent or PassRole case.
- A separate toxic-combination analysis. Port and vulnerability findings raise a path's exploitability inside the risk score instead.
- The `rules/` layer with `HC-*` rule files, MITRE and CIS mapping per rule, and the rule catalog.
- The Crypt Keeper AI narrator (Amazon Bedrock). All text is templated.
- Decoy bucket, decoy access key and the CLI listing of decoys. Exorcist mode and a leaderboard in the maze.
- Live AWS mode, the Checkov/Trivy backend, and AWS Amplify configuration.
- Features of the extra specs marked optional in each `tasks.md` (listed there with the reason).

## Out of scope (do not build)
- Scanning application source code or testing websites for SQL injection/XSS.
- Applying any change to a live cloud account.
- Anything that requires real customer data or real credentials.

## Hackathon context
- Kiroween 2026, category: Frankenstein (game engine + graph security engine + IaC parsers + CI/PR integration). The plan to wrap open-source scanners and an AI narrator was not carried out.
- Deadline: Dec 4, 2026, 2:00 PM PT. Target submission: Dec 3.
- Judging: Potential Impact, Technological Implementation (depth of Kiro use), Design, Innovation, Presentation.

## Success criteria for the demo
- A judge opens the live URL, picks "The Asylum", and within 30 seconds sees the haunted door, a ghost trail to the golden pumpkin, and the blast radius.
- One click proposes a Terraform diff; approving it re-scans and shows the path closed with before/after numbers.
- Whether the live URL is published is recorded in `readme.md` (it said "coming soon" on 2026-11-26).
