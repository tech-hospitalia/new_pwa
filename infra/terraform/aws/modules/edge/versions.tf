# D-51 (7), advisor decision 2026-12-02: the edge as code (CloudFront → ALB), validated in CI only — never applied from here (no deploy).
terraform {
  required_version = ">= 1.17.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.74.0"
    }
  }
}
