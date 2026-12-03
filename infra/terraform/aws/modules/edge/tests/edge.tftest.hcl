# D-51 (7): settings tests for the edge, run with a mock AWS provider (`terraform test`, plan only — nothing is created or applied).

mock_provider "aws" {
  override_data {
    target = data.aws_ec2_managed_prefix_list.cloudfront_origin_facing
    values = { id = "pl-3b927c52" }
  }
  override_data {
    target = data.aws_secretsmanager_secret_version.origin_verify
    values = { secret_string = "synthetic-origin-verify-0123456789abcdef" }
  }
}

variables {
  name                     = "hl-test"
  vpc_id                   = "vpc-0123456789abcdef0"
  public_subnet_ids        = ["subnet-0aaaaaaaaaaaaaaa1", "subnet-0bbbbbbbbbbbbbbb2"]
  alb_certificate_arn      = "arn:aws:acm:eu-central-1:111111111111:certificate/00000000-0000-0000-0000-000000000001"
  origin_domain_name       = "origin.synthetic.example"
  origin_verify_secret_arn = "arn:aws:secretsmanager:eu-central-1:111111111111:secret:hl-origin-verify"
  tenants = {
    hospitalia = {
      domains             = ["hospitalia.synthetic.example", "provider.hospitalia.synthetic.example", "admin.hospitalia.synthetic.example"]
      acm_certificate_arn = "arn:aws:acm:us-east-1:111111111111:certificate/00000000-0000-0000-0000-000000000002"
    }
  }
}

run "alb_trusts_cloudfront_only_and_appends_xff" {
  command = plan

  assert {
    condition     = aws_lb.web.xff_header_processing_mode == "append" && aws_lb.web.enable_xff_client_port == false
    error_message = "X-Forwarded-For must be appended without the client port (D-13/D-14)."
  }
  assert {
    condition     = aws_lb.web.drop_invalid_header_fields && aws_lb.web.idle_timeout == 60
    error_message = "Drop invalid headers; idle timeout 60 s (ADR-0014 §10)."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.alb_from_cloudfront.prefix_list_id == "pl-3b927c52" && aws_vpc_security_group_ingress_rule.alb_from_cloudfront.cidr_ipv4 == null
    error_message = "ALB ingress must come from the CloudFront origin-facing prefix list only."
  }
  assert {
    condition     = aws_lb_listener.https.default_action[0].type == "fixed-response" && aws_lb_listener.https.default_action[0].fixed_response[0].status_code == "403"
    error_message = "Requests without the origin-verify header must get 403."
  }
  assert {
    condition = alltrue([for r in aws_lb_listener_rule.surface : anytrue([for c in r.condition :
    length(c.http_header) > 0 && c.http_header[0].http_header_name == "X-Origin-Verify"])])
    error_message = "Every forwarding rule must require the origin-verify header."
  }
  assert {
    condition     = alltrue([for tg in aws_lb_target_group.web : tg.health_check[0].path == "/healthz"])
    error_message = "Target health checks use /healthz (ADR-0014 §10)."
  }
}

run "cloudfront_caches_only_static_assets_and_forwards_host" {
  command = plan

  assert {
    condition     = aws_cloudfront_distribution.tenant["hospitalia"].default_cache_behavior[0].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    error_message = "Pages are never cached (CachingDisabled)."
  }
  assert {
    condition     = one([for b in aws_cloudfront_distribution.tenant["hospitalia"].ordered_cache_behavior : b.path_pattern]) == "/_next/static/*"
    error_message = "Only /_next/static/* is cached."
  }
  assert {
    condition     = one([for b in aws_cloudfront_distribution.tenant["hospitalia"].ordered_cache_behavior : b.cache_policy_id]) == "658327ea-f89d-4fab-a63d-7e88639e58f6"
    error_message = "Static assets use Managed-CachingOptimized."
  }
  assert {
    condition     = aws_cloudfront_origin_request_policy.viewer.headers_config[0].header_behavior == "allViewer"
    error_message = "The viewer Host must reach the origin (tenant resolution)."
  }
  assert {
    condition     = one([for o in aws_cloudfront_distribution.tenant["hospitalia"].origin : o.custom_origin_config[0].origin_protocol_policy]) == "https-only"
    error_message = "CloudFront → ALB is HTTPS only."
  }
  assert {
    condition     = aws_cloudfront_distribution.tenant["hospitalia"].viewer_certificate[0].minimum_protocol_version == "TLSv1.2_2021"
    error_message = "Viewer TLS 1.2 minimum."
  }
  assert {
    condition     = length(aws_cloudfront_distribution.tenant["hospitalia"].aliases) == 3
    error_message = "One distribution carries the tenant's verified domains."
  }
}

run "tenant_certificate_must_be_in_us_east_1" {
  command = plan
  variables {
    tenants = {
      hospitalia = {
        domains             = ["hospitalia.synthetic.example"]
        acm_certificate_arn = "arn:aws:acm:eu-central-1:111111111111:certificate/00000000-0000-0000-0000-000000000003"
      }
    }
  }
  expect_failures = [var.tenants]
}
