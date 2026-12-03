# Minimal ECS Fargate proof stack (R18): one cluster, the API and the three web apps, each a Fargate service running the image digest it is
# given. No task role: the application never calls AWS APIs (D-68, no cloud SDK). Everything is tagged with the time box.

data "aws_region" "current" {}

locals {
  web_apps = toset(["patient-web", "provider-web", "admin-web"])
  api_port = 4000
  # The API's name inside the Service Connect namespace; the web apps reach it only through Service Connect (D-51 (6)).
  api_alias        = "api"
  api_internal_url = "https://${local.api_alias}:${local.api_port}"

  tags = merge(var.tags, {
    time_boxed = var.time_box_ends
    managed_by = "terraform"
    component  = "fargate-proof"
  })

  log_options = {
    "awslogs-group"  = aws_cloudwatch_log_group.app.name
    "awslogs-region" = data.aws_region.current.region
  }

  web_secret_arns = flatten([for s in values(var.web_secrets) : values(s)])
  api_secret_arns = var.proof_mode ? [] : values(var.api_secrets)
  # Secret ARNs as the execution role sees them: a `:json-key::` suffix is not part of the resource ARN.
  secret_resource_arns = distinct(compact(concat(
    [for a in concat(local.web_secret_arns, local.api_secret_arns) : regex("^(arn:[^:]+:secretsmanager:[^:]+:[0-9]+:secret:[^:]+)", a)[0]],
    [var.registry_credentials_secret_arn == null ? "" : var.registry_credentials_secret_arn],
  )))
}

resource "aws_ecs_cluster" "this" {
  name = "${var.name}-proof"
  service_connect_defaults {
    namespace = aws_service_discovery_http_namespace.this.arn
  }
  tags = local.tags
}

# Cloud Map namespace for Service Connect (the BFF→API link, D-51 (6)).
resource "aws_service_discovery_http_namespace" "this" {
  name        = "${var.name}.proof.internal"
  description = "Service Connect namespace for the ${var.name} Fargate proof"
  tags        = local.tags
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/hl/${var.name}/proof"
  retention_in_days = var.log_retention_days
  tags              = local.tags
}

# Execution role: what the ECS agent needs to start a task — pull the image, write logs, read the referenced secrets. Nothing else.
resource "aws_iam_role" "execution" {
  name = "${var.name}-proof-execution"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy" "execution" {
  name = "start-tasks"
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        # ECR pull (unused for a non-ECR registry). Narrow Resource to the repository ARNs once the registry is chosen.
        { Sid = "EcrPull", Effect = "Allow", Resource = "*", Action = ["ecr:GetAuthorizationToken", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"] },
        { Sid = "Logs", Effect = "Allow", Resource = "${aws_cloudwatch_log_group.app.arn}:*", Action = ["logs:CreateLogStream", "logs:PutLogEvents"] },
      ],
      length(local.secret_resource_arns) == 0 ? [] : [
        { Sid = "Secrets", Effect = "Allow", Resource = local.secret_resource_arns, Action = ["secretsmanager:GetSecretValue"] },
      ],
      length(var.secrets_kms_key_arns) == 0 ? [] : [
        { Sid = "SecretsKms", Effect = "Allow", Resource = var.secrets_kms_key_arns, Action = ["kms:Decrypt"] },
      ],
    )
  })
}

# Security groups: ALB → web tasks (their own port only) → API (4000 only). Nothing else reaches either.
resource "aws_security_group" "web" {
  name        = "${var.name}-proof-web"
  description = "Web apps: from the edge ALB only"
  vpc_id      = var.vpc_id
  tags        = local.tags
}

resource "aws_security_group" "api" {
  name        = "${var.name}-proof-api"
  description = "API: from the web tasks only"
  vpc_id      = var.vpc_id
  tags        = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "web_from_alb" {
  for_each                     = var.alb_security_group_id == null ? {} : var.web_ports
  security_group_id            = aws_security_group.web.id
  description                  = "${each.key} from the edge ALB"
  referenced_security_group_id = var.alb_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = each.value
  to_port                      = each.value
  tags                         = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "api_from_web" {
  security_group_id            = aws_security_group.api.id
  description                  = "API from the web tasks only"
  referenced_security_group_id = aws_security_group.web.id
  ip_protocol                  = "tcp"
  from_port                    = local.api_port
  to_port                      = local.api_port
  tags                         = local.tags
}

resource "aws_vpc_security_group_egress_rule" "web_to_api" {
  security_group_id            = aws_security_group.web.id
  description                  = "To the API"
  referenced_security_group_id = aws_security_group.api.id
  ip_protocol                  = "tcp"
  from_port                    = local.api_port
  to_port                      = local.api_port
  tags                         = local.tags
}

# HTTPS out: image registry, CloudWatch Logs, Secrets Manager (through NAT or VPC endpoints). Narrow to endpoint prefix lists when known.
resource "aws_vpc_security_group_egress_rule" "https" {
  for_each          = { web = aws_security_group.web.id, api = aws_security_group.api.id }
  security_group_id = each.value
  description       = "HTTPS to registry, logs and secrets"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  tags              = local.tags
}

resource "aws_vpc_security_group_egress_rule" "api_extra" {
  for_each          = { for e in var.api_egress : "${e.port}-${e.cidr}" => e }
  security_group_id = aws_security_group.api.id
  description       = each.value.description
  cidr_ipv4         = each.value.cidr
  ip_protocol       = "tcp"
  from_port         = each.value.port
  to_port           = each.value.port
  tags              = local.tags
}
