# Staging root (D-67, founder 2026-12-02 22:11 Cairo): Bahrain (me-south-1) for the current work — provisional, synthetic data only,
# explicitly time-boxed. NOT the production region: that stays gated on counsel's PDPL view and a verified KSA region (D-64). Validated in CI
# only; never applied from this repository without explicit approval (no deploy).
terraform {
  required_version = ">= 1.17.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.74.0"
    }
  }
  # Remote state lives in the logging account (D-64); the backend block is added when that account exists.
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      environment = "staging"
      data        = "synthetic-only"
      time_boxed  = var.time_box_ends
      managed_by  = "terraform"
    }
  }
}

module "edge" {
  source                   = "../../modules/edge"
  name                     = "hl-staging"
  vpc_id                   = var.vpc_id
  public_subnet_ids        = var.public_subnet_ids
  alb_certificate_arn      = var.alb_certificate_arn
  origin_domain_name       = var.origin_domain_name
  origin_verify_secret_arn = var.origin_verify_secret_arn
  tenants                  = var.tenants
}

# R18 / D-74: the ECS Fargate proof of the same multi-arch image digests (docs/runbooks/fargate-proof.md). Off unless `fargate_proof` is
# set; always in proof mode here (no database exists yet: the API must fail closed). The web tasks get no ingress until the edge module
# exports its ALB security group and target groups (then pass them as alb_security_group_id / web_target_group_arns).
module "app" {
  source                = "../../modules/app"
  count                 = var.fargate_proof == null ? 0 : 1
  name                  = "hl-staging"
  time_box_ends         = var.time_box_ends
  tags                  = { environment = "staging", data = "synthetic-only" }
  proof_mode            = true
  vpc_id                = var.vpc_id
  private_subnet_ids    = var.fargate_proof.private_subnet_ids
  alb_security_group_id = null
  images                = var.fargate_proof.images
  cpu_architecture      = var.fargate_proof.cpu_architecture
  web_environment       = var.fargate_proof.web_environment
  web_secrets           = var.fargate_proof.web_secrets
  log_retention_days    = var.fargate_proof.log_retention_days
}

output "fargate_proof" {
  description = "Cluster, task definitions, security groups and log group of the Fargate proof (null when it is off)."
  value = var.fargate_proof == null ? null : {
    cluster_name         = module.app[0].cluster_name
    task_definition_arns = module.app[0].task_definition_arns
    security_group_ids   = module.app[0].security_group_ids
    log_group_name       = module.app[0].log_group_name
    private_subnet_ids   = var.fargate_proof.private_subnet_ids
  }
}
