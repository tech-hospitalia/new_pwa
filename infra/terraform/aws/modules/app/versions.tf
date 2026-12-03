# R18 / D-70 / D-74: ECS Fargate proof stack for the same multi-arch image digests that scripts/container-portability-check.sh builds.
# Validated and tested with a mock provider only; never planned against an account or applied from here (D-12: no AWS account yet).
terraform {
  required_version = ">= 1.17.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.74.0"
    }
  }
}
