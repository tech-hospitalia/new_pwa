# Terraform

Validated and tested in CI only (`terraform-edge` job: `fmt`, `init -backend=false`, `validate`, `test` with mock providers). Nothing here is
planned against an AWS account or applied from this repository without explicit approval (CLAUDE.md: no deploy).

Cloud-specific code is isolated per cloud (D-68): everything AWS lives under `aws/`; a Huawei Cloud deployment would be a sibling
`huawei/` module set (Terraform's Huawei Cloud provider), not a rewrite. The application itself contains no cloud-specific code
(`packages/web-bff/src/cloud-neutral.test.ts`).

| Folder | What |
|---|---|
| `aws/modules/edge/` | CloudFront per tenant + ALB locked to CloudFront (D-51 (7)) |
| `aws/envs/staging/` | Staging root: region variable (default **me-south-1**, D-67), synthetic data only, time-boxed |
| `huawei/` | *Not built* — portability target (D-68); needs its own evaluation |

## Region (D-67)
- **Staging now: Bahrain (me-south-1)**, provisional, synthetic data only, with a required `time_box_ends` date.
- **Production region is not locked.** It is gated on counsel's PDPL view and a verified KSA region (me-central-2 GA status and per-service
  parity for ECS Fargate, ElastiCache for Valkey and RDS, verified from AWS directly — D-64).
- me-south-1 is an **opt-in region**: the account must enable it before anything can be created there.
- AWS's own Regions list (checked 2026-12-02) has **no Saudi region**; the in-Kingdom option today is **Huawei Cloud (Riyadh)** — a
  separate deployment path that needs its own evaluation and is not in scope now (D-67). Hosting is decided per scenario; keep modules
  region- and account-agnostic so another region (or, after evaluation, another cloud) is a deployment change.

## Changing region (migration path)
The region is one variable (`var.region` in each environment root, e.g. `aws/envs/staging`); modules never hard-code a region. Moving staging (or later production)
to a KSA region is a configuration change:
1. Confirm the target region offers every service used (ECS Fargate, ALB, ElastiCache for Valkey, RDS for PostgreSQL, Secrets Manager, KMS,
   S3 Object Lock) and that the account has it enabled.
2. Set `region` to the new code; create the regional resources there (ACM certificate for the ALB, VPC, secrets). CloudFront and its
   us-east-1 viewer certificates are global and unchanged.
3. Move data with the restore drill (backup in the old region → restore in the new one → reconcile; AT16 procedure), then switch the
   CloudFront origin to the new ALB.
4. Tear down the old region's resources after the reconciliation is signed off.
