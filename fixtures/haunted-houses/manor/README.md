# The Manor (easy)

> INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY

**Story:** An old manor's front door is wide open. The caretaker's skeleton key opens every room in the house, including the vault of customer records.

**What HauntedCloud should find**
- Haunted door: `aws_instance.web`, reachable from the internet on ports 22 and 80 (`aws_security_group.web`).
- Skeleton key: the instance role `manor-web-role`, stealable via the metadata service (IMDSv1 allowed).
- Golden pumpkin: `aws_s3_bucket.customers` (tagged `pii`, `prod`).
- Ghost trail: internet → web instance → manor-web-role → customer bucket (3 hops).
- Choke point: `s3:*` on `*` in `manor-web-s3`. Scoping it to the app's own bucket closes the path.
- Invisible ghost: the final read is not logged (CloudTrail has no S3 data events).

**Good fixes to propose**
1. Scope `manor-web-s3` to the app's bucket (closes the path).
2. Restrict SSH to an office CIDR (reduces exposure).
3. Require IMDSv2 (`http_tokens = "required"`).
4. Add S3 data events to the trail (makes the ghost visible).
