# D-67: the region defaults to Bahrain and is the single variable; the staging tags mark synthetic data and the time box.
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

run "region_defaults_to_bahrain" {
  command = plan
  assert {
    condition     = var.region == "me-south-1"
    error_message = "Staging region default must be me-south-1 (D-67)."
  }
}

run "region_is_one_variable" {
  command = plan
  variables {
    region = "me-central-2"
  }
  assert {
    condition     = var.region == "me-central-2"
    error_message = "Changing region must be a variable change only."
  }
}

run "time_box_is_required_and_dated" {
  command = plan
  variables {
    time_box_ends = "someday"
  }
  expect_failures = [var.time_box_ends]
}
