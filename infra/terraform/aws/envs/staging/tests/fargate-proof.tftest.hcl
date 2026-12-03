# R18 / D-74: the Fargate proof is off by default and, when switched on, runs in proof mode in the staging region with the staging tags.
mock_provider "aws" {
  override_data {
    target = module.edge.data.aws_ec2_managed_prefix_list.cloudfront_origin_facing
    values = { id = "pl-3b927c52" }
  }
  override_data {
    target = module.edge.data.aws_secretsmanager_secret_version.origin_verify
    values = { secret_string = "synthetic-origin-verify-0123456789abcdef" }
  }
}

variables {
  time_box_ends            = "2027-03-31"
  vpc_id                   = "vpc-0123456789abcdef0"
  public_subnet_ids        = ["subnet-0aaaaaaaaaaaaaaa1", "subnet-0bbbbbbbbbbbbbbb2"]
  alb_certificate_arn      = "arn:aws:acm:me-south-1:111111111111:certificate/00000000-0000-0000-0000-000000000001"
  origin_domain_name       = "origin.synthetic.example"
  origin_verify_secret_arn = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-origin-verify"
  tenants = {
    hospitalia = {
      domains             = ["hospitalia.synthetic.example"]
      acm_certificate_arn = "arn:aws:acm:us-east-1:111111111111:certificate/00000000-0000-0000-0000-000000000002"
    }
  }
}

run "proof_is_off_by_default" {
  command = plan
  assert {
    condition     = length(module.app) == 0
    error_message = "The Fargate proof must not be deployed unless fargate_proof is set."
  }
}

run "proof_runs_in_proof_mode" {
  command = plan
  variables {
    fargate_proof = {
      images = {
        api            = "registry.synthetic.example/hl-api@sha256:4734dbe7606bf100cd4b222daab856f23b8d63cc2237ab6d54c27a45ec60bc62"
        "patient-web"  = "registry.synthetic.example/hl-patient-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
        "provider-web" = "registry.synthetic.example/hl-provider-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
        "admin-web"    = "registry.synthetic.example/hl-admin-web@sha256:e04a07e474b863e0eadcc0c9a71fc132304ef2cd43e13257c200badfaaa5c3c1"
      }
      private_subnet_ids = ["subnet-0ccccccccccccccc3", "subnet-0ddddddddddddddd4"]
      cpu_architecture   = "ARM64"
      web_secrets = {
        "patient-web"  = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-patient-AbCdEf" }
        "provider-web" = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-provider-AbCdEf" }
        "admin-web"    = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-admin-AbCdEf" }
      }
    }
  }
  assert {
    condition     = length(module.app) == 1 && length(module.app[0].service_names) == 3
    error_message = "Proof mode: three web services, the API started once with run-task (no API service)."
  }
}
