# Runbook: ECS Fargate proof of the container images (R18)

> **2026-12-03 — scope under D-77/D-79.** AWS Bahrain (Fargate) is the **development and staging** deployment path, synthetic data only (D-67, D-79). It is **not** the production path: production is in the Kingdom (D-77), with Huawei Cloud Riyadh as the named option (D-68). What survives unchanged: the container images, their digests and the portability proof (R18) — the same digests are what an in-Kingdom Kubernetes (CCE) deployment will run. Keeping the proven image indexes is decided and built (D-80 (4), option (a), §2).
>
> **Re-framed 2026-12-03 ~03:06 EET (founder, D-81).** Production is **per hospital, on each hospital's local cloud** (e.g. Huawei Cloud), not one central in-Kingdom cloud; AWS Bahrain is compliant **for now** for dev/staging/spike. **AWS access is available** (D-81 (c)), so this runbook is no longer blocked on the account's existence; the account details, budget and time box still need confirming with the founder before step 3 (apply), because apply creates billable resources.

Status: **prepared, not run.** AWS access confirmed by the founder (D-81 (c)); needs, before step 3: the account id, budget and time box confirmed with the founder, and credentials delivered to the environment that runs it. Nothing in this runbook has been executed. No AWS account, credentials,
`terraform plan` or `apply` has been used, and no cost has been incurred. The advisor approved the proof in principle (R18, D-70, D-74).
Running it creates billable resources, so it needs explicit approval of the account, the budget and the time box before step 3.

**Goal (R18).** The same multi-arch image index digests that `scripts/container-portability-check.sh` built and proved on Docker run on ECS
Fargate with no rebuild, on both `X86_64` and `ARM64`. The pass criteria are:
- every task runs as uid 1000 from exactly that digest;
- the web apps pass their `/healthz` health checks;
- the API fails closed without configuration.

**Code.** The module is `infra/terraform/aws/modules/app/`, wired into `infra/terraform/aws/envs/staging` as `module.app`. It is off unless the
`fargate_proof` variable is set, and it is always in proof mode there. The module's settings are tested with a mock provider (`terraform test`).

> Everything below uses synthetic data only. Never put real patient data, real secrets in a shell history, or production credentials into
> this proof. Commands that show a value in angle brackets need it filled in. Re-check every CLI flag against the installed tool's `--help`
> on the day: the flags here were written from documentation and memory, not run.

## 0. Unverified facts to check on the day (AWS documentation or the console, not memory)
| # | Check | Why |
|---|---|---|
| V1 | Fargate **ARM64 (Graviton)** is offered in me-south-1 | The ARM64 half of the proof |
| V2 | **ECS Service Connect** and **AWS Private CA** are available in me-south-1 | Only needed outside proof mode, i.e. for the real BFF→API hop (D-51 (6)) |
| V3 | **ECR** accepts the OCI image index and attestation manifests that buildx produces, and keeps an image pushed by digest only | Registry choice |
| V4 | `describe-tasks` reports `containers[].imageDigest` as the **index** digest or the **platform manifest** digest when the task definition names an index digest | Interpreting check C3 |
| V5 | An empty Fargate bind-mount volume is root-owned (0755) unless the image already has that path | This is why the module mounts no writable volume (see `tasks.tf`) |
| V6 | The ECS Exec restrictions (read-only root filesystem, needs a task role) | This runbook avoids ECS Exec and uses `run-task` command overrides instead |
| V7 | Current prices for Fargate (per vCPU-hour and GB-hour, x86 and ARM), NAT gateway, interface VPC endpoints, CloudWatch Logs, ECR storage and Secrets Manager in me-south-1 | §8 cost estimate |

## 1. Prerequisites (all need a decision or an owner)
1. **Account (D-12).** A dedicated non-production AWS account for staging, created and owned by the founder or advisor. It should **not** be a
   personal account and **not** the future logging account (D-53). MFA is on the root user. The root user is not used for this runbook.
2. **Region opt-in (D-67).** me-south-1 is opt-in. The account administrator enables it (`aws account enable-region --region-name me-south-1`,
   then wait until `aws account get-region-opt-status --region-name me-south-1` reports `ENABLED`).
3. **Operator identity.** An SSO/IAM Identity Center role for the operator, with short-lived credentials and no access keys. Its permissions:
   - ECS, EC2 security groups, CloudWatch Logs, Cloud Map, ECR (if ECR is chosen) and Secrets Manager create/delete;
   - `iam:CreateRole`/`PutRolePolicy`/`DeleteRole*`/`PassRole`, limited to `hl-staging-proof-*`.

   The module creates the only task-side role, the **execution role**. It can pull images, write to the proof's log group and read the
   referenced secrets, and nothing more. The tasks get **no task role**: the application holds no AWS permissions (D-68).
4. **Spend cap before anything is created.**
   - Create an AWS Budget for the account with a low monthly limit (amount: founder decision) and e-mail alerts at 50 %, 80 % and 100 %
     of actual spend, plus a forecast alert.
   - Optionally, add a Budget action that applies a deny policy to the operator role at 100 %.
   - Turn on Cost Anomaly Detection.
   - Budgets alert with a delay and do not stop running resources: the time-boxed teardown (§7) is the real cap.
5. **Time box.** Choose `time_box_ends` (YYYY-MM-DD; for example, the day after the proof). It is a required variable and is tagged on every
   resource. Put a calendar reminder on that date for the teardown (§7) and name the person responsible.
6. **Network.** Use a VPC with at least two **private** subnets. Tasks get no public IPs (`assign_public_ip = false`).
   - The tasks need an HTTPS path to the registry, CloudWatch Logs and Secrets Manager. Either use a NAT gateway, or use interface VPC
     endpoints (`ecr.api`, `ecr.dkr`, `logs`, `secretsmanager`) plus the S3 gateway endpoint for ECR layers.
   - The staging Terraform does **not** create the VPC (it takes `vpc_id`). Create it separately for the proof (console or a short-lived
     stack) and delete it in §7. NAT and endpoints are billed per hour.
7. **Synthetic secrets.** Each web app refuses to start in production without an `INTERNAL_PROXY_SECRET` of at least 32 characters
   (ADR-0014 E-3), so each needs one synthetic secret in Secrets Manager.
   - Create the three secrets so that the value never appears on screen or in shell history. The ARN is printed; the value is not:
     ```sh
     for s in patient provider admin; do
       aws secretsmanager create-secret --region me-south-1 --name "hl-staging-proof/proxy-$s" \
         --tags Key=time_boxed,Value=<time_box_ends> Key=data,Value=synthetic-only \
         --secret-string "$(aws secretsmanager get-random-password --region me-south-1 --password-length 48 \
                             --exclude-punctuation --query RandomPassword --output text)" --query ARN --output text
     done
     ```
   - The API needs no secret in proof mode: failing closed without configuration is the point of the proof.
8. **Tools pinned and recorded in the evidence:**
   - Terraform 1.17.3 and hashicorp/aws 6.74.0 (lock file committed);
   - AWS CLI v2;
   - `crane` (go-containerregistry) or `skopeo`;
   - `jq`.

## 2. Keep the proven image indexes (no rebuild)
The digests to deploy are the **index** digests that `scripts/container-portability-check.sh` prints (`ok: hl-<image> pushed as one index
sha256:…`). They come from the run that passed the Docker checks, so record that run's output in the evidence.

**Decided and built (D-80 (4), option (a)).** The script pushes to a *throwaway* local registry and removes it on exit. Run it with
`KEEP_INDEXES_DIR=<dir>` and, after the Docker checks pass, it saves each proven index as an OCI image layout in `<dir>/hl-<image>`
(tag `$CONTAINER_TAG`, default `portability`) and writes `<dir>/digests.txt`. The saver (`scripts/save-oci-layout.py`, standard library
only) fetches every manifest, config and layer by digest and refuses any blob whose bytes do not hash to its digest; a failed save leaves no
layout behind (test: `scripts/save-oci-layout.test.sh`). CI does not keep the layouts as artifacts (size); run it on the machine that will
do the copy. Option (b), a durable registry copy, is not built.

Then copy each index **by digest** to the registry the tasks will pull from. Use a copy that preserves digests and never pulls or rebuilds
for one platform.

1. **ECR (if chosen).**
   - Create one repository per image: `hl-api`, `hl-patient-web`, `hl-provider-web` and `hl-admin-web`. Give them immutable tags,
     scan on push, and the time-box tag.
   - **Do not** add a lifecycle rule that expires untagged images, or give each index an immutable proof tag (for example,
     `r18-<date>`) as well. Tasks still reference the digest only.
   - Log in to ECR:
     ```sh
     aws ecr get-login-password --region me-south-1 | crane auth login <account>.dkr.ecr.me-south-1.amazonaws.com -u AWS --password-stdin
     ```
2. **Copy.** Use one of these, depending on where the indexes are:
   ```sh
   # registry → registry, digest preserved
   crane copy <source-registry>/hl-api@sha256:<index> <dest-registry>/hl-api@sha256:<index>
   # OCI layout → registry (option a)
   skopeo copy --all --preserve-digests oci:<dir>/hl-api:portability docker://<dest-registry>/hl-api@sha256:<index>
   ```
   Do not use `docker pull`/`docker push`, which moves one platform at a time and can change the digest. Do not use
   `docker buildx imagetools create` either: it writes a new index, and the digest can change.
3. **Verify the digest survived the copy.** For each image, every line must match the source exactly:
   ```sh
   crane digest <dest-registry>/hl-api@sha256:<index>             # prints sha256:<index>
   crane manifest <dest-registry>/hl-api@sha256:<index> | jq -r '.manifests[] | select(.platform.os=="linux") | "\(.platform.architecture) \(.digest)"'
   ```
   The second command lists the per-platform manifest digests (amd64 and arm64). Save its output: check C3 compares against it.
4. **Non-ECR registry.** For any other private OCI registry, put `{"username":"…","password":"…"}` in a Secrets Manager secret (created
   as in §1.7, value never on screen) and pass its ARN as `registry_credentials_secret_arn`. ECR needs nothing extra.

## 3. Apply (only after §1 and §2, with approval)
Create `proof.auto.tfvars` in `infra/terraform/aws/envs/staging/`. Do not commit it: it names account resources. It contains no secret
values, only ARNs.

```hcl
time_box_ends = "<YYYY-MM-DD>"
vpc_id        = "<vpc-…>"
fargate_proof = {
  images = {
    api            = "<registry>/hl-api@sha256:<index>"
    "patient-web"  = "<registry>/hl-patient-web@sha256:<index>"
    "provider-web" = "<registry>/hl-provider-web@sha256:<index>"
    "admin-web"    = "<registry>/hl-admin-web@sha256:<index>"
  }
  private_subnet_ids = ["<subnet-…>", "<subnet-…>"]
  cpu_architecture   = "X86_64"      # second pass: "ARM64"
  web_environment = {
    "patient-web"  = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "proof-patient" }
    "provider-web" = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "proof-provider" }
    "admin-web"    = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "proof-admin" }
  }
  web_secrets = {
    "patient-web"  = { INTERNAL_PROXY_SECRET = "<arn of hl-staging-proof/proxy-patient>" }
    "provider-web" = { INTERNAL_PROXY_SECRET = "<arn of hl-staging-proof/proxy-provider>" }
    "admin-web"    = { INTERNAL_PROXY_SECRET = "<arn of hl-staging-proof/proxy-admin>" }
  }
}
# The staging root also declares the edge (CloudFront + ALB) variables. The proof does not create the edge (see -target below), so
# placeholders are enough; they must still pass the edge's validation.
public_subnet_ids        = ["<subnet-public-a>", "<subnet-public-b>"]
alb_certificate_arn      = "arn:aws:acm:me-south-1:<account>:certificate/placeholder"
origin_domain_name       = "origin.placeholder.invalid"
origin_verify_secret_arn = "arn:aws:secretsmanager:me-south-1:<account>:secret:placeholder"
tenants = { proof = { domains = ["proof.placeholder.invalid"], acm_certificate_arn = "arn:aws:acm:us-east-1:<account>:certificate/placeholder" } }
```

Then run:

```sh
cd infra/terraform/aws/envs/staging
terraform init -lockfile=readonly            # local state for the proof: no remote backend exists yet (D-64), keep the state file safe
terraform plan  -target=module.app -out=proof.tfplan      # review: only module.app resources, all tagged time_boxed=<date>
terraform apply proof.tfplan
terraform output -json fargate_proof > /tmp/proof-out.json
```

About `-target=module.app`:
- It is used on purpose. It creates only the proof stack, not the CloudFront/ALB edge, which needs verified tenant domains and certificates.
- Terraform warns that `-target` is for exceptional use. This time-boxed proof is one.
- In proof mode the web services get **no inbound rule**. The edge module does not yet export its ALB security group, and the proof
  needs none: health checks run inside each container.

## 4. Checks and pass criteria
Set the variables once:

```sh
C=$(jq -r .cluster_name /tmp/proof-out.json)
LG=$(jq -r .log_group_name /tmp/proof-out.json)
SUBNETS=$(jq -r '.private_subnet_ids | join(",")' /tmp/proof-out.json)
SG_API=$(jq -r .security_group_ids.api /tmp/proof-out.json)
SG_WEB=$(jq -r .security_group_ids.web /tmp/proof-out.json)
TD() { jq -r ".task_definition_arns[\"$1\"]" /tmp/proof-out.json; }
```

| # | Check | Command | Pass criterion |
|---|---|---|---|
| C1 | Web tasks running | `aws ecs wait services-stable --cluster $C --services patient-web provider-web admin-web`, then `aws ecs list-tasks --cluster $C --service-name <svc>` and `aws ecs describe-tasks --cluster $C --tasks <arns>` | Each service has `runningCount == desiredCount == 1`; each task has `lastStatus == RUNNING`; no task stopped with an error in `aws ecs describe-services … --query 'services[].events[:5]'` |
| C2 | Health checks green | `describe-tasks … --query 'tasks[].containers[].{n:name,h:healthStatus}'` | `HEALTHY` for every web container. The health command runs Node's fetch against `http://127.0.0.1:$PORT/healthz` inside the container, the same command verified locally |
| C3 | Same digest, no rebuild | `describe-tasks … --query 'tasks[].containers[].{n:name,image:image,d:imageDigest}'` | `image` is exactly the `…@sha256:<index>` that was applied. `imageDigest` equals the **index** digest, or the **platform manifest** digest that the index lists for this architecture (§2 step 3, V4). Anything else fails |
| C4 | Architecture | Start a one-off task per task definition with a command override: `aws ecs run-task --cluster $C --launch-type FARGATE --task-definition $(TD patient-web) --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG_WEB],assignPublicIp=DISABLED}" --overrides '{"containerOverrides":[{"name":"patient-web","command":["sh","-c","echo arch-probe $(uname -m) uid=$(id -u)"]}]}'`. Repeat for `api` with `$SG_API`. Wait with `aws ecs wait tasks-stopped`, then read the log stream (`aws logs tail $LG --log-stream-name-prefix patient-web --since 15m`) | The log line reads `arch-probe x86_64 uid=1000` on the X86_64 pass and `arch-probe aarch64 uid=1000` on the ARM64 pass. The override keeps the image, digest, user and read-only root filesystem of the task definition; it was checked locally on the built image: `arch-probe x86_64 uid=1000` |
| C5 | API fails closed (proof mode) | `aws ecs run-task --cluster $C --launch-type FARGATE --task-definition $(TD api) --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG_API],assignPublicIp=DISABLED}"`, then `aws ecs wait tasks-stopped …`, then `describe-tasks … --query 'tasks[].containers[].exitCode'` and `aws logs tail $LG --log-stream-name-prefix api --since 15m` | The exit code is non-zero (1 locally) and the log contains `Invalid configuration (fail closed)`, naming keys only, never values. A task that keeps running fails the check |
| C6 | Hardening as deployed | `aws ecs describe-task-definition --task-definition $(TD <svc>) --query 'taskDefinition.{a:runtimePlatform.cpuArchitecture,c:containerDefinitions[0].{u:user,ro:readonlyRootFilesystem,p:privileged,img:image}}'` | `user` is `1000`, `readonlyRootFilesystem` is true, `privileged` is absent or false, the architecture is as applied, and the image is the digest |
| C7 | No secret values in the definition | `describe-task-definition … --query 'taskDefinition.containerDefinitions[0].{env:environment,sec:secrets}'` | The environment holds no secret values; secrets appear as ARNs only |

**Second pass (ARM64).** Set `cpu_architecture = "ARM64"`, then `terraform plan -target=module.app -out=proof.tfplan` and
`terraform apply proof.tfplan`. Only the task definitions and services change. Repeat C1–C7.
**R18's Fargate row passes only when both passes pass with the same four index digests.**

## 5. Optional: full API start (not part of the R18 proof)
Starting the API for real needs a database, the IdP settings, `INTERNAL_PROXY_KEYS` and Service Connect TLS with an AWS Private CA (D-51 (6)).
Outside proof mode the module refuses to plan without `service_connect_tls` and a `DATABASE_URL` secret. Private CA has a material monthly
charge (V7). That is a staging decision, not this proof.

## 6. Evidence capture
Write the evidence to `docs/test-evidence/<YYYY-MM-DD>-fargate-proof/`:
- `README.md`, recording:
  - who ran the proof, and when (UTC);
  - the account alias, not the account number;
  - the region, the tool versions and the four index digests;
  - each check's PASS/FAIL per architecture, with links to the raw files.
- Raw outputs: one file per check and per architecture, for example `c3-x86_64.json` and `c4-arm64.log`.
  - Redact account IDs and ARNs to `<account>`.
  - Log lines must contain no secret: the app logs key names only.
- `terraform-plan.txt`, the resource list from `terraform show proof.tfplan`, without variable values.
- `teardown.txt`: `terraform destroy` output and the post-teardown listing (§7).

Then update the following, with "Fargate: PASS (x86_64, arm64)" or the precise failure. Never "passed" without the files above:
- the R18 row in `docs/release-checklist.md`;
- D-71/D-74 in the decision log;
- `docs/STATUS.md`.

## 7. Teardown (same day, and no later than `time_box_ends`)
```sh
cd infra/terraform/aws/envs/staging
terraform destroy -target=module.app          # review the list: only module.app resources
aws ecs list-clusters --region me-south-1                                    # the proof cluster is gone
aws resourcegroupstaggingapi get-resources --region me-south-1 --tag-filters Key=time_boxed,Values=<time_box_ends>   # empty
```

Then delete what Terraform did not create:
- the three synthetic secrets (`aws secretsmanager delete-secret --secret-id … --recovery-window-in-days 7`, or
  `--force-delete-without-recovery` for synthetic proof secrets);
- the ECR repositories (or keep them, if the proof indexes are to be retained; that is a decision);
- the VPC, NAT gateway, Elastic IP and VPC endpoints created for the proof;
- the local `terraform.tfstate*` and `proof.auto.tfvars`. Never commit them.

Check the Billing console's cost by service for that day after 24 hours, and record it in the evidence README.

## 8. Cost notes. UNVERIFIED: estimates to be confirmed with the AWS Pricing Calculator for me-south-1 (V7)
No prices are stated here on purpose: none were checked against AWS. Work out the estimate before approval, and record the actual cost
from Billing afterwards.

| Item | How it is billed (to confirm) | Proof quantity (default sizes) |
|---|---|---|
| Fargate tasks | per vCPU-hour + per GB-hour, per second with a one-minute minimum; ARM64 is priced separately (usually lower) | 3 web services × 0.25 vCPU / 0.5 GB × hours running, plus a few one-off `run-task` minutes (C4, C5); ×2 passes |
| NAT gateway (if used) | per hour + per GB processed | 1 gateway × hours. The image pulls (~200 MB compressed per image per architecture, per the local build) count as processed GB. Often the largest line for a short proof |
| Interface VPC endpoints (if used instead of NAT) | per endpoint per AZ per hour + per GB | 4 endpoints × number of AZs × hours |
| CloudWatch Logs | per GB ingested + stored (retention 7 days in staging) | negligible for the proof (expected MBs) |
| ECR | per GB-month stored + data transfer | four indexes × 2 architectures |
| Secrets Manager | per secret per month (prorated) + per API calls | 3 secrets for under a day |
| Cloud Map namespace (Service Connect) | to confirm | 1 HTTP namespace |
| AWS Private CA | per CA per month (material) | **0 in proof mode.** Only for §5 |

Estimate = Σ (unit price from the calculator × quantity above). Keep the proof window short, a few hours, and tear down the same day: the
hourly items (NAT or endpoints, Fargate) dominate.
