---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/**/*.ts", "apps/**/game/**/*.ts", "apps/**/analyst/**/*.ts"]
---

# Security graph model (shared vocabulary)

All modules must use exactly these node and edge types. Add a new type only by updating this file first.

## Nodes
| type | Examples | Notes |
| --- | --- | --- |
| `internet` | The single virtual INTERNET node | Source of all external attacks |
| `entry` | Load balancer, API Gateway stage, Lambda function URL, public IP | Exposure computed by analysis |
| `compute` | EC2 instance, ECS task, EKS pod, Lambda function | Can carry an attached role |
| `identity` | IAM role, IAM user, instance profile, OIDC provider | |
| `policy` | IAM managed / inline policy | Expanded into edges, kept for evidence |
| `data` | S3 bucket, RDS instance, DynamoDB table, EBS snapshot | Carries `sensitivity` 0..1 |
| `secret` | Secrets Manager secret, SSM SecureString, KMS key, hard-coded key | Crown jewel by default |
| `ai` | Bedrock agent, SageMaker endpoint, chatbot | Can carry a tool role |
| `logging` | CloudTrail trail, GuardDuty detector, flow logs config | Used by detection coverage |

Every node: `{ id, type, subtype, name, source: { file, line }, tags, exposure (0..1), sensitivity (0..1), findings: string[] }`.

## Edges (directed: attacker at `from` can reach `to`)
| kind | Meaning | Typical MITRE ATT&CK |
| --- | --- | --- |
| `network` | Network reachability (SG/NACL/route allows traffic) | T1190 Exploit Public-Facing Application |
| `runs-as` | Compute runs with this identity (instance profile, task role, Lambda role) | T1552.005 Cloud Instance Metadata API |
| `assume` | Identity can `sts:AssumeRole` into another identity | T1078.004 Valid Accounts: Cloud Accounts |
| `pass-role` | Identity can pass a role to a service it can create/update | T1548 Abuse Elevation Control |
| `escalate` | Identity can grant itself more permissions | T1098 Account Manipulation |
| `read` | Identity can read data/secret | T1530 Data from Cloud Storage |
| `write` | Identity can modify data/compute | T1565 Data Manipulation |
| `invoke` | Identity or AI can call a function/agent | T1648 Serverless Execution |
| `credential` | Node contains a usable credential for an identity (e.g. key in env var) | T1552 Unsecured Credentials |
| `prompt` | Untrusted input can steer an AI node | (OWASP LLM01 Prompt Injection) |

Every edge: `{ from, to, kind, technique, weight (difficulty, >0), evidence: { file, line, statement }, logged: boolean | null }`.
- `weight`: 1 = trivial, 5 = needs a known exploit, 10 = hard. Lower weight = easier for attacker.
- `logged`: whether this step would appear in logs (filled by detection analysis; null = unknown).

## Analysis definitions
- Entry point: node reachable from `internet` in one `network` edge.
- Crown jewel: `data` or `secret` node with sensitivity ≥ 0.7, or manually pinned.
- Attack path: simple path from `internet` to a crown jewel; rank with Yen's k-shortest paths on `weight`.
- Blast radius of node N: all nodes reachable from N over attacker edges (BFS), returned with hop distance and summed sensitivity.
- Choke point: edge (or node) whose removal disconnects the most attack paths; tie-break by lowest fix cost.

## Required properties (fast-check)
1. Adding an edge never shrinks any blast radius.
2. Removing an edge never creates a new attack path.
3. Every reported path starts at `internet` and ends at a crown jewel, with every hop an existing edge.
4. Applying a proposed remediation never increases total risk.
5. Blast radius of N always contains N's direct successors.
6. Scan is deterministic: same input → identical output (ordering included).
