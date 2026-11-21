# HauntedCloud play guide

Learn HauntedCloud by playing it. Three missions in the game, one optional mission in the terminal. Each step says what you see, and what it really means in cloud security.

Every word in quotes below is what the screen says. All houses are fake and read-only: nothing here touches a cloud account.

---

## 0. Start the game

Open PowerShell:

```powershell
cd "E:\Kiro Hackathon\HauntedCloud"
npm install
npm run dev
```

Open <http://localhost:3000>. The first compile takes a few seconds.

To stop: press `Ctrl+C` in that PowerShell window (if Windows asks "Terminate batch job (Y/N)?", answer `Y`).

Use a window at least 1280 px wide. The Inspector panel with the Fix tab sits on the right; on a narrow window it hides behind an **Inspector** button at the bottom.

### Controls

| Do this | Keys or mouse |
| --- | --- |
| Pick a door (before you enter) | Arrow keys or `W` `A` `S` `D` cycle the doors, `Enter` goes in. Or click a button "Enter through ...". |
| Move to the next room | Arrow keys or `W` `A` `S` `D` (the side must match an exit, for example "S side"). Or click the button under **Exits**. Or click the room. |
| Inspect the room you stand in | `Enter` |
| Open the fix of the selected bridge | `F` (select the bridge first, see Mission 2) |
| Plain view / back to the maze | `L`, or the button "Lights on (L)" / "Lights off (L)" |
| Zoom the maze | Mouse wheel |
| Pan the maze | Drag |
| Select a corridor | Click it |
| Undo, start over | Buttons **Back**, **Restart** |

Click the maze once so it has the keyboard focus. The HUD is the strip of numbers and buttons above the maze. If a key does nothing, that is the usual reason.

### Legend

| Halloween element | What it looks like | What it means |
| --- | --- | --- |
| Haunted door | A room with a red outline and a small red door icon. The list calls it "entry point". | Entry point: something reachable from the internet |
| Ghost trail | A line of purple squares along the corridors (the replay) | Attack path |
| Golden pumpkin | A gold room with a pumpkin icon. The Rooms list says "crown jewel". | Crown jewel: sensitive data store or secret |
| Skeleton key | The key ring in the HUD: "Keys: Skeleton key x1" | A stolen credential or role |
| Cursed key | "Cursed key (privilege step)" or "(admin-equivalent role)" on the key ring | Privilege escalation to admin |
| Red fog | The **Red fog** button. Reached rooms get a "hop N" label. | Blast radius: everything reachable from a room, hop by hop |
| Menace level | "Menace level 90" in the HUD | Risk score of the top attack path |
| Bottleneck bridge | A bridge icon on a corridor with the label "bridge: closes 2 of 2 paths" | Choke point: the one step whose fix closes the most paths |
| Invisible ghost corridor | A faded corridor labelled "not logged" | An attack step that no log would record |
| Flickering corridor | A corridor labelled "maybe" | A step that depends on a condition |
| Garlic ward | Corridor label "sealed by fix"; room text "sealed" | A fix you approved |
| Jack-o'-lantern | A small lantern in a room, labelled "lantern waiting" or "lantern lit" | A decoy trap that records the touch and raises an alarm |
| "?" rooms, "N rooms not shown." | Dark rooms you have not reached | Fog of war, and nodes outside the visible set |
| Par | "Weight 3 · par 3" | Weight of your route against the engine's best route |

---

## Mission 1: The Manor (tutorial)

**Goal:** enter through the open door and reach the golden pumpkin in 3 rooms, which is par.

### Steps

1. **Pick the house.** On the start screen click **manor** (easy). Wait for "Scanning..." to finish.
   - *What you see:* a dark maze with one red-outlined room and a few "?" rooms. The HUD says "Choose an entry point.", "Weight 0 · par 3", "Menace level 90".
   - *What it really means:* HauntedCloud scanned a Terraform plan. "par 3" is the weight of the best attack path the engine found. "Menace level 90" is its risk score.

2. **Choose the door.** Under **Entry points** click "Enter through manor-web", or press `Enter`.
   - *What you see:* "In manor-web (hop 1)", "Weight 1 · par 3", and the message "Entered through manor-web."
   - *What it really means:* the haunted door is a server open to the whole internet (ports 22 and 80 from 0.0.0.0/0).

3. **Take the key.** Press `S`. The exit list says "manor-web-role (S side, runs-as, T1552.005)".
   - *What you see:* "In manor-web-role (hop 2)" and "Keys: Skeleton key x1".
   - *What it really means:* the skeleton key is the server's role credentials. An attacker on the server can steal them (the plan still allows IMDSv1).

4. **Pick the right door to the pumpkin.** The role has two exits: "manor-app-assets-example (E side, read + write, T1530)" and "manor-customer-records-example (N side, read + write, T1530)". Press `W` for the customer records.
   - *What you see:* "You reached manor-customer-records-example." and "You reached a crown jewel in 3 rooms. Your weight is 3, the engine's best route weighs 3 (perfect)." The HUD shows "Weight 3 · par 3 · 0 · perfect".
   - *What it really means:* the role is allowed `s3:*` on `*`, so it can read every bucket, including the one tagged `pii` and `prod`.

### Try the three helpers

- **Watch the ghost.** Press **Watch the ghost**. It replays the engine's top attack path: "Replay of the top attack path started.", then "Replay step 1 of 3." and so on, about one step per second. Each step shows its technique and evidence. Step 1 is "network · technique T1190 · certain · Not logged", step 2 "runs-as · technique T1552.005 · certain · Unknown", step 3 "read + write · technique T1530 · certain · Not logged". Use **Next step** to go by hand and **Stop** to end it.
  - *Means:* the same route, with the evidence the engine used for each step.
- **Red fog.** Go **Back** to manor-web-role, then press **Red fog**. The panel reads "Red fog from manor-web-role", "2 nodes reached, total sensitivity 0.90, 1 crown jewels." and "hop 1: manor-app-assets-example, manor-customer-records-example". Press it again to turn it off.
  - *Means:* the blast radius: what an attacker can touch after stealing this one identity. The fog starts from the room you press it in; at the pumpkin it reaches 0 nodes.
- **Lights on.** Press `L`. You get the plain graph with a legend, the node list and the same numbers. Press `L` again ("Lights off (L)") to return. Your run is kept.
  - *Means:* the same analysis without the game, for people who prefer a diagram.

### What you learned

- A breach is a chain: open server, then its role, then the data.
- "par" is the engine's best route. You can match it, never beat it.
- The skeleton key is a role credential, not a password you guessed.

### Check yourself

Which of the three steps is cheapest to fix, and what does the fix change?

<details>
<summary>Answer</summary>

The last one, the role's read of the customer bucket (fix cost 1). Scope the `s3:*` on `*` in `manor-web-s3` to the app's own bucket. The web app keeps reading its assets bucket and loses the customer data. Closing the door instead (removing 0.0.0.0/0 on ports 22 and 80) costs 3.

</details>

### If you get stuck

- **The wrong exit ("manor-app-assets-example").** It is a data room, not a pumpkin, so you get "Stuck at manor-app-assets-example: no way forward." and the box "Stuck: there is no way forward from here. Go back or restart." Press **Back**.
- **A key does nothing.** The maze has no focus. Click the maze, then press the key. Pressing a side with no exit says "No way out on that side."
- **"The run is over. Restart to play again."** You already won. Press **Restart**.
- **Red fog says "0 nodes reached".** You pressed it at the pumpkin. Go back a room and press it again.

> **Your notes.** Anything confusing? Write it in `docs/PLAYTEST_NOTES.md` (mission, step, what you expected, what happened, how confusing 1-3). The file already exists with a template.

---

## Mission 2: The Asylum

**Goal:** reach the golden pumpkin, spot the cursed key, then close every route with one fix.

### Play it

Pick **asylum** (medium). The HUD says "Weight 0 · par 10". Enter through "asylum-api" and follow this route. Two rooms are both called "asylum-api": the first is the door (type entry), the second is the function behind it (type compute). The **Rooms** tab shows the types.

| Step | You press | Room | Corridor | Weight |
| --- | --- | --- | --- | --- |
| 1 | `Enter` | asylum-api (door) | invoke, T1648: the function URL needs no authentication | 2 |
| 2 | `A` | asylum-api (function) | invoke, T1648 | 2 |
| 3 | `S` | asylum-fn-role | runs-as, T1552.005 | 2 |
| 4 | `D` | asylum-admin-role | pass-role, T1548 | 3 |
| 5 | `W` | asylum/prod/db-password | read + write, T1530 | 1 |

- **The cursed key.** At step 4 the key ring changes from "Keys: Skeleton key x1" to "Keys: Skeleton key x2, Cursed key (privilege step)". *What it means:* the function's role may pass any role (`iam:PassRole` on `*`) and create a function (`lambda:CreateFunction`), so it can start a function that runs as the admin role. That is privilege escalation. Open **Move log (5)** to read the evidence.
- **Score.** "Weight 10 · par 10 · 0 · perfect". The win box says "You reached a crown jewel in 5 rooms. Your weight is 10, the engine's best route weighs 10 (perfect)."
- **The second pumpkin.** The database "asylum-customers" is one more step (credential from the secret). The run ends at the first pumpkin, so the exit is listed but you cannot take it. The engine lists it as a second path.

### Read the detection result

The HUD says "Top route: First seen at step 5 of 5 · Stealth 20% · Partly visible".

*What it means:* only step 5 (reading the secret) is recorded, by CloudTrail management events. The step you enter through is "Not logged", and steps 2 to 4 are "Unknown" because AWS documentation does not say which log records them. An attacker gets through four steps before anything is written down. Stealth 20% is the share of steps that are provably not logged.

### Fix it

1. **Select the bridge.** Open the **Attack paths** tab in the Inspector, find "P1", and press **Show edge details** under "Step 4: pass-role from asylum-fn-role to asylum-admin-role". Below the maze, a panel appears: "Bottleneck bridge: closes 2 of 2 paths", "Scope iam:PassRole to one non-admin role (Resource or iam:PassedToService)", "Fix cost 1 of 5 (rule FC-6)." You can also click that corridor in the maze.
2. Press **Fix this**. The **Fix** tab opens.
3. **Read the diff.** It changes one line in `asylum/main.tf`: `Resource = "*"` becomes `Resource = "arn:aws:iam::123456789012:role/asylum-fn-role"`. The box "Roles that may be passed" is pre-filled and marked "Suggested from the plan: confirm this value."
4. Press **Check fix**. Result: "Check result: no problems found. Crown jewels reachable: 2 before, 0 after."
5. Press **Approve** (it is off until the check passes). Nothing is written to your files or to AWS.

### Watch the maze change

- The HUD says "The maze changed after the fix. Choose an entry point again.", "No winnable route remains after the fix." and "After the fix: crown jewels reachable 2 to 0; listed paths 2 to 0; top risk 82 to 0."
- Walk in again: door, function, "asylum-fn-role". You get "Stuck at asylum-fn-role: no way forward." The exit reads "asylum-admin-role (E side, pass-role, T1548, sealed by fix)". Click it and you get "Sealed by fix: the corridor to asylum-admin-role is closed."
- Open the **Rooms** tab: "asylum-admin-role" is "sealed", and so are the two rooms you never reached (secret and database), listed as "Unrevealed room".
- The **Before and after the fix** card in the Fix tab:

| Row | Value |
| --- | --- |
| Crown jewels reachable | 2 before, 0 after |
| Exposed sensitivity | 1.8 before, 0 after |
| Reached from the internet | 6 before, 3 after nodes; 2 before, 0 after crown jewels |
| Cost of the cheapest cut | 1 before, 0 after |
| Required access | intact |
| Edges removed | 1 |
| Attack paths listed | 2 before, 0 after |

**Why this one fix closes every route.** Both routes share their first four steps. The route to the database is the route to the secret plus one more step. The pass-role step is step 4 of both, so cutting it stops both. It is also the cheapest cut (cost 1), and the app keeps working: "Required access: intact".

### If you get stuck

- **I only see a different bridge.** Bridges have different costs. The right one says "Fix cost 1 of 5". Pressing `F` with nothing selected opens the first bridge the maze shows, which is not this one. Select the bridge first.
- **Approve is off.** You have not pressed **Check fix**, or you edited a value after checking. The text says "Not checked yet." or "The patch changed since the last check: out of date, check again." Check again.
- **Check fix is off.** A value is missing ("Fill in the values above, then check the fix.").
- **A corridor will not open.** Corridors after your fix say "sealed by fix". That is the point of the mission. **Reset** in the Fix tab undoes the fix and the maze goes back to the original.
- **I cannot find the Fix tab.** On a narrow window press **Inspector** at the bottom.

> **Your notes.** Write what confused you in `docs/PLAYTEST_NOTES.md`.

---

## Mission 3: The Possessed Lab

**Goal:** find all three doors and their routes, fix what can be fixed, and learn why one route stays open.

### Several doors, far apart

Pick **possessed-lab** (hard). The HUD (the strip above the maze) says "Weight 0 · par 3" and "Menace level 85". Only one door is lit at a time, and the rest of the maze is dark ("?"). Use the arrow keys or `W` `A` `S` `D` to cycle the doors (the view jumps to the next door), then `Enter` to go in. Or click "Enter through lab-chat-api", "Enter through lab-web" or "Enter through lab-ci-deploy-role".

The **minimap** in the bottom-right corner shows the whole maze. Doors are outlined in red and your room is marked in the accent colour.

### The three routes

| Door | Plain words | Route (rooms) | Weight |
| --- | --- | --- | --- |
| lab-chat-api (AI chatbot) | A chatbot anyone can talk to. Its AI agent can be talked into acting, and the agent's role can read the customer bucket. | lab-chat-api, lab-support-agent (prompt, OWASP LLM01), lab-agent-tools-role (runs-as), possessed-lab-customer-data-example (read) | 8 |
| lab-web (load balancer to the old container) | A public load balancer in front of an old container with a known flaw. Its task role reads the orders table and the partner keys. | lab-web, lab-legacy (network, T1190), lab-task-role (runs-as), lab-orders or lab/prod/partner-keys (read) | 5 |
| lab-ci-deploy-role (CI/CD trust) | The deploy robot trusts any GitHub repository (`repo:*`). It reads the Terraform state, or borrows a second role. | lab-ci-deploy-role, then possessed-lab-tf-state-example (read), or lab-deploy-role (assume) then possessed-lab-customer-data-example or lab/prod/partner-keys (read) | 3 to the state bucket |

Par is 3 (the CI route to the state bucket). The chatbot route scores "Weight 8 · par 3 · +5 · wandering" and the load balancer route "Weight 5 · par 3 · +2 · wandering". Ratings: at or under par "perfect", up to 1.5 times par "good", else "wandering".

### Fix all

1. Open the **Fix** tab and press **Fix all (minimal fix set)**.
2. The plan has two changes: a diff that removes the customer bucket from the agent's tool role (keeping the support knowledge base), and a snippet that limits the CI trust to one repository. The snippet needs **Repository** and **Branch**. **Check fix** stays off until you fill both. Try `example-org/example-repo` and `main`.
3. **Check fix**: "Check result: no problems found. Crown jewels reachable: 4 before, 2 after." Then **Approve**.

What closes, from the **Before and after the fix** card:

| Row | Value |
| --- | --- |
| Crown jewels reachable | 4 before, 2 after |
| Exposed sensitivity | 3.6 before, 1.8 after |
| Reached from the internet | 13 before, 9 after nodes; 4 before, 2 after crown jewels |
| Cost of the cheapest cut | 5 before, 3 after |
| Edges removed | 2 |
| Attack paths listed | 6 before, 2 after |

The chatbot route and both CI routes are removed. The CI door disappears from the entry list.

**What stays.** The HUD says "After the fix: crown jewels reachable 4 to 2; listed paths 6 to 2; top risk 89 to 89." The Fix tab says "Risk that remains (1)", "Do not treat the result as fully fixed.", and "Some steps remain (listed above): the result is not a full fix." The remaining step is the load balancer to the old container ("Rule FC-9: This fix changes how the system is built, so no patch is generated."). The advice is "Detach the backend from the entry (or take the entry down)."

**Why it cannot be patched away.** The engine knows a cheaper cut: narrow the container's task role so it cannot read the orders table and the partner keys. But the old app needs exactly those two reads to work, so the engine never proposes it. Authentication in front of the container, or taking the entry down, changes how the system is built, so there is no safe Terraform patch to generate.

### Set the lantern trap

1. In the Fix tab press **Reset**. The Fix tab returns to its list and the maze returns to the original ("The maze is back to the original.").
2. Under **Decoys**, find "lab-web to lab-legacy: a decoy is ready" and press **Review decoy**.
3. Read the suggestion: "Decoy suggestion: Decoy secret", "Readable by lab-task-role", "Name lab/prod/db-admin-backup". P2: "Before: Not seen in the logs we can confirm", "After: First seen at step 4 of 4 (new)", "Before: No alarm", "After: Alarm at step 4 of 4 (new)". P3: "After: First seen at step 4 of 4 (no change)" and "After: Alarm at step 4 of 4 (new)". Also "Alarm wired. Nobody is subscribed yet: add an alert email to be told."
4. Press **Check fix**: "Real edges changed: 0. Real reachability changed: 0. A touch is recorded at step 4." Press **Approve**: "The decoy closes no route and changes no attack path or fix."
5. The HUD now lists "Jack-o'-lantern in lab-task-role: Waiting".
6. Press **Watch the ghost** (you do not need to enter a door). The message says "Replaying P2: passes the lab-task-role. Replay started." After step 3 the lantern lights and the line changes to "Attacker detected at step 4. Alarm at step 4".

**"First seen" versus "alarm".** "First seen at step N" means a log records that step, so a person could find it afterwards. "Alarm at step N" means an alarm is raised, so someone is told while it happens. Without the decoy, P3 was already "First seen at step 4 of 4" (the partner keys read is logged) but had "No alarm". The decoy adds the alarm and does not change what is seen. The decoy never closes a route.

### If you get stuck

- **A door I cannot see.** Only one door is lit. Press an arrow key or `W` `A` `S` `D` to jump to the next one, or use the buttons under **Entry points**. The minimap shows where each door is.
- **"N rooms not shown."** The maze shows at most 40 rooms. The plain view ("Lights on") shows everything.
- **Check fix is off.** Fill in Repository and Branch. "Fill in the values above, then check the fix."
- **Approve is off.** Check first. If the Fix tab says problems were found, change the fix and check again.
- **"Review decoy" says a value is needed.** Fill in the box it asks for, then check.
- **The ghost does not show the lantern.** The lantern lights when the replay reaches its room, after step 3.

> **Your notes.** Write what confused you in `docs/PLAYTEST_NOTES.md`.

---

## Mission 4 (optional): beyond the game

The same engine runs in your terminal. In PowerShell, from the repo folder:

```powershell
npm run build:cli
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
node apps/cli/dist/haunted.js scan fixtures/haunted-houses/manor/plan.json --tf fixtures/haunted-houses/manor
node apps/cli/dist/haunted.js scan fixtures/haunted-houses/asylum/plan.json --tf fixtures/haunted-houses/asylum
node apps/cli/dist/haunted.js scan fixtures/haunted-houses/possessed-lab/plan.json
```

The first line of the Manor output says "8 nodes, 6 edges, 1 entry points, 1 attack paths", and the Asylum output ends with "Choke point" and "Minimal fix set (cost 1)", the same pass-role fix you approved. The setting `[Console]::OutputEncoding` is only there so the arrows print correctly.

### What the PR bot would say

The demo change adds one more public function URL to the Asylum. This writes the changed copy to a temp folder (no Git branch, no Terraform) and compares it:

```powershell
$d = Join-Path $env:TEMP "haunted-demo-head"
node --input-type=module -e "import { buildDemoFiles } from './scripts/lib/demo-pr.mjs'; import fs from 'node:fs'; const f = buildDemoFiles(p => fs.readFileSync(p, 'utf8')); fs.mkdirSync(process.argv[1], { recursive: true }); fs.writeFileSync(process.argv[1] + '/main.tf', f.tf); fs.writeFileSync(process.argv[1] + '/plan.json', f.plan);" $d
node apps/cli/dist/haunted.js diff --base fixtures/haunted-houses/asylum/plan.json --head "$d/plan.json" --tf $d
$LASTEXITCODE
node apps/cli/dist/haunted.js diff --base fixtures/haunted-houses/asylum/plan.json --head "$d/plan.json" --tf $d --markdown
```

Expect "This change opens 1 new entry point and 2 new attack paths.", the new door `aws_lambda_function_url.live`, two critical paths (risk 82 and 80), a fix that sets `authorization_type = "AWS_IAM"`, and exit code `1` (a new path fails the check). With `--markdown` you get the sticky pull request comment: the heading "Attack path check", a table, a Mermaid diagram and "Suggested fixes". More in [PR_BOT.md](PR_BOT.md).

> **Your notes.** Write what confused you in `docs/PLAYTEST_NOTES.md`.

---

## Your notes file

`docs/PLAYTEST_NOTES.md` already exists with this template. Add one row per confusing moment:

```markdown
# Playtest notes

| Mission | Step | What I expected | What happened | How confusing (1-3) |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
```

1 means a small hiccup, 3 means you got stuck.
