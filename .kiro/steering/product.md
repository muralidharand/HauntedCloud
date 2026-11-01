---
inclusion: always
---

# Product: HauntedCloud — The Attack-Path Maze

## One-liner
Cloud attack-path analysis you can play. HauntedCloud turns real cloud infrastructure (Terraform, CloudFormation, IAM JSON) into a haunted maze, so users see their cloud through an attacker's eyes, then seal every path with a verified fix.

## Who it is for
- Primary: cloud and platform engineers who write Terraform and want to know "can an attacker reach our data?"
- Secondary: security teams triaging cloud risk; students learning cloud security.
- Hackathon judges: must be able to run it in one click with built-in sample clouds and no login.

## Problem
Cloud breaches rarely come from one bug. They come from chains: an exposed endpoint, plus an over-privileged role, plus a reachable data store. Scanners list hundreds of separate findings; teams cannot see which ones connect into a real path to sensitive data.

## Core features (MVP — must ship)
1. Entry point detection ("haunted doors"): resources reachable from the internet.
2. Attack path analysis ("ghost trails"): ranked routes from entry points to crown jewels.
3. Blast radius ("red fog"): everything reachable after compromising one node.
4. Crown jewel tagging ("golden pumpkin"): sensitive data stores and secrets.
5. Choke points ("bottleneck bridge"): the single fix that closes the most paths.
6. IAM privilege escalation ("cursed key"): known escalation patterns.
7. Toxic combinations: findings that are only critical together.
8. Detect → Trace → Defend → Validate loop: propose a Terraform fix, user approves, re-scan proves the path is closed.
9. Maze game: the maze is generated from the security graph. Haunt mode (play the attacker).

## Signature differentiators (build after MVP)
- "Can your logs see the ghost?": detection coverage per path step (CloudTrail, data events, GuardDuty, flow logs) and a stealth score.
- "What if this key leaks?": one-click blast radius for any credential or role.
- Jack-o'-lantern traps: honeytoken / decoy suggestions placed on choke points, output as Terraform.

## Out of scope (do not build)
- Scanning application source code or testing websites for SQL injection/XSS.
- Applying any change to a live cloud account.
- Anything that requires real customer data or real credentials.

## Hackathon context
- Kiroween 2026, category: Frankenstein (game engine + graph security engine + IaC parsers + open-source scanners + AI narrator).
- Deadline: Dec 4, 2026, 2:00 PM PT. Target submission: Dec 3.
- Judging: Potential Impact, Technological Implementation (depth of Kiro use), Design, Innovation, Presentation.

## Success criteria for the demo
- A judge opens the live URL, picks "The Asylum", and within 30 seconds sees the haunted door, a ghost trail to the golden pumpkin, and the blast radius.
- One click proposes a Terraform diff; approving it re-scans and shows the path closed with before/after numbers.
