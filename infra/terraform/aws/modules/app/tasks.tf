# Task definitions and services. Every container: image by digest, uid 1000 (`node` in the image), read-only root filesystem, all Linux
# capabilities dropped, never privileged (Fargate refuses privileged containers; the field is left out), configuration from environment
# and Secrets Manager only.
#
# Read-only root filesystem — checked locally on the built images (2026-12-03, docker --read-only --user 1000 --cap-drop ALL): the three
# web apps start and pass the health-check command below; the API reaches its configuration check and fails closed (a full API start needs a
# database and is verified on Fargate, see docs/runbooks/fargate-proof.md; its source writes no files at runtime). The only write seen is
# Next's image optimizer (`/_next/image`) creating `.next/cache`; no app uses next/image, so that unused route errors instead of filling a
# disk. No writable volume is mounted: Fargate does not support tmpfs, and an empty Fargate bind mount is root-owned (per AWS docs, to be
# re-checked), so uid 1000 could not write to it without an image change (mkdir + chown in web.Dockerfile — a new digest).

locals {
  common_container = {
    user                   = "1000"
    essential              = true
    readonlyRootFilesystem = true
    linuxParameters        = { initProcessEnabled = true, capabilities = { drop = ["ALL"] } }
    # ADR-0014 §10: stop timeout ≥ the target group's 30 s deregistration delay.
    stopTimeout           = 35
    repositoryCredentials = var.registry_credentials_secret_arn == null ? null : { credentialsParameter = var.registry_credentials_secret_arn }
  }

  api_env = var.proof_mode ? { NODE_ENV = "production" } : merge(var.api_environment, {
    NODE_ENV = "production"
    API_HOST = "0.0.0.0" # reachable by the Service Connect proxy; the security group admits the web tasks only
    API_PORT = tostring(local.api_port)
  })
  api_secrets = var.proof_mode ? {} : var.api_secrets

  web_env = { for app in local.web_apps : app => merge(lookup(var.web_environment, app, {}), {
    NODE_ENV         = "production"
    PORT             = tostring(var.web_ports[app])
    API_INTERNAL_URL = local.api_internal_url
  }) }

  # Health checks run inside the container with Node's fetch (the slim image has no curl): web /healthz, API liveness (never the database,
  # so a database outage does not restart healthy tasks — ADR-0014 §10).
  health = {
    api = "fetch('http://127.0.0.1:${local.api_port}/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
    web = "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
  }

  containers = merge(
    {
      api = merge(local.common_container, {
        name             = "api"
        image            = var.images["api"]
        portMappings     = [{ name = "api", containerPort = local.api_port, protocol = "tcp", appProtocol = "http" }]
        environment      = [for k in sort(keys(local.api_env)) : { name = k, value = local.api_env[k] }]
        secrets          = [for k in sort(keys(local.api_secrets)) : { name = k, valueFrom = local.api_secrets[k] }]
        healthCheck      = { command = ["CMD", "node", "-e", local.health.api], interval = 15, timeout = 5, retries = 3, startPeriod = 30 }
        logConfiguration = { logDriver = "awslogs", options = merge(local.log_options, { "awslogs-stream-prefix" = "api" }) }
      })
    },
    { for app in local.web_apps : app => merge(local.common_container, {
      name             = app
      image            = var.images[app]
      portMappings     = [{ name = app, containerPort = var.web_ports[app], protocol = "tcp", appProtocol = "http" }]
      environment      = [for k in sort(keys(local.web_env[app])) : { name = k, value = local.web_env[app][k] }]
      secrets          = [for k in sort(keys(lookup(var.web_secrets, app, {}))) : { name = k, valueFrom = var.web_secrets[app][k] }]
      healthCheck      = { command = ["CMD", "node", "-e", local.health.web], interval = 15, timeout = 5, retries = 3, startPeriod = 30 }
      logConfiguration = { logDriver = "awslogs", options = merge(local.log_options, { "awslogs-stream-prefix" = app }) }
    }) },
  )
}

resource "aws_ecs_task_definition" "this" {
  for_each                 = local.containers
  family                   = "${var.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = tostring(var.task_size.cpu)
  memory                   = tostring(var.task_size.memory)
  execution_role_arn       = aws_iam_role.execution.arn
  # No task_role_arn: the application holds no AWS permissions (D-68).
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }
  # A null repositoryCredentials is dropped so the definition stays minimal.
  container_definitions = jsonencode([{ for k, v in each.value : k => v if v != null }])
  tags                  = local.tags
}

resource "aws_ecs_service" "api" {
  count                  = var.proof_mode ? 0 : 1
  name                   = "api"
  cluster                = aws_ecs_cluster.this.id
  task_definition        = aws_ecs_task_definition.this["api"].arn
  desired_count          = var.desired_count
  launch_type            = "FARGATE"
  propagate_tags         = "SERVICE"
  enable_execute_command = false
  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.api.id]
    assign_public_ip = false
  }
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.this.arn
    service {
      port_name      = "api"
      discovery_name = local.api_alias
      client_alias {
        dns_name = local.api_alias
        port     = local.api_port
      }
      dynamic "tls" {
        for_each = var.service_connect_tls == null ? [] : [var.service_connect_tls]
        content {
          role_arn = tls.value.role_arn
          issuer_cert_authority {
            aws_pca_authority_arn = tls.value.pca_arn
          }
        }
      }
    }
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = false
  }
  tags = local.tags

  lifecycle {
    precondition {
      condition     = var.service_connect_tls != null
      error_message = "Outside proof_mode the BFF→API hop needs TLS (D-51 (6)): set service_connect_tls."
    }
    precondition {
      condition     = contains(keys(var.api_secrets), "DATABASE_URL")
      error_message = "Outside proof_mode the API needs DATABASE_URL from Secrets Manager (api_secrets)."
    }
  }
}

resource "aws_ecs_service" "web" {
  for_each                          = local.web_apps
  name                              = each.key
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = aws_ecs_task_definition.this[each.key].arn
  desired_count                     = var.desired_count
  launch_type                       = "FARGATE"
  propagate_tags                    = "SERVICE"
  enable_execute_command            = false
  health_check_grace_period_seconds = contains(keys(var.web_target_group_arns), each.key) ? 60 : null
  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.web.id]
    assign_public_ip = false
  }
  # Client only: the web app resolves https://api:4000 through Service Connect; it offers nothing in the namespace itself. Off in proof mode
  # (there is no API service to reach, and the Service Connect proxy would share the small proof task's CPU and memory).
  dynamic "service_connect_configuration" {
    for_each = var.proof_mode ? [] : [aws_service_discovery_http_namespace.this.arn]
    content {
      enabled   = true
      namespace = service_connect_configuration.value
    }
  }
  dynamic "load_balancer" {
    for_each = contains(keys(var.web_target_group_arns), each.key) ? [var.web_target_group_arns[each.key]] : []
    content {
      target_group_arn = load_balancer.value
      container_name   = each.key
      container_port   = var.web_ports[each.key]
    }
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = false
  }
  tags = local.tags
}
