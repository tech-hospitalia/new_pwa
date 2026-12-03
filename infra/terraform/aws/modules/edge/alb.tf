# ALB in front of the three web apps. It accepts traffic from CloudFront only — the managed origin-facing prefix list AND a secret origin
# header checked by every listener rule (the prefix list alone admits any CloudFront distribution, D-51 (7), D-52 (3)).

data "aws_ec2_managed_prefix_list" "cloudfront_origin_facing" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

data "aws_secretsmanager_secret_version" "origin_verify" {
  secret_id = var.origin_verify_secret_arn
}

resource "aws_security_group" "alb" {
  name        = "${var.name}-alb"
  description = "ALB: HTTPS from CloudFront origin-facing addresses only"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "alb_from_cloudfront" {
  security_group_id = aws_security_group.alb.id
  description       = "HTTPS from CloudFront only"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront_origin_facing.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "alb_to_targets" {
  security_group_id = aws_security_group.alb.id
  description       = "To the web targets in the VPC"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 3000
  to_port           = 3002
}

resource "aws_lb" "web" {
  name                       = "${var.name}-web"
  load_balancer_type         = "application"
  internal                   = false
  security_groups            = [aws_security_group.alb.id]
  subnets                    = var.public_subnet_ids
  drop_invalid_header_fields = true
  # D-13/D-14: append the connecting peer to X-Forwarded-For; never pass the browser's value through or drop it; no client port.
  xff_header_processing_mode = "append"
  enable_xff_client_port     = false
  # ADR-0014 §10: idle timeout ≤ 60 s; web and API keep-alive are 65 s so the ALB never reuses a closed socket.
  idle_timeout = 60
}

resource "aws_lb_target_group" "web" {
  for_each    = var.web_target_ports
  name        = "${var.name}-${each.key}"
  port        = each.value
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id
  health_check {
    path                = "/healthz" # ADR-0014 §10: answers 200 for any Host and never calls the API
    matcher             = "200"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 15
  }
  deregistration_delay = 30
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.web.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.alb_certificate_arn
  # Anything without the origin-verify header (i.e. not from our CloudFront) is refused.
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

locals {
  # Surface by host prefix (provider.* / admin.*); everything else is the patient site. Each rule also requires the secret header.
  surface_rules = {
    admin    = { priority = 10, hosts = ["admin.*"] }
    provider = { priority = 20, hosts = ["provider.*"] }
    patient  = { priority = 30, hosts = ["*"] }
  }
}

resource "aws_lb_listener_rule" "surface" {
  for_each     = local.surface_rules
  listener_arn = aws_lb_listener.https.arn
  priority     = each.value.priority
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web[each.key].arn
  }
  condition {
    http_header {
      http_header_name = "X-Origin-Verify"
      values           = [data.aws_secretsmanager_secret_version.origin_verify.secret_string]
    }
  }
  condition {
    host_header {
      values = each.value.hosts
    }
  }
}
