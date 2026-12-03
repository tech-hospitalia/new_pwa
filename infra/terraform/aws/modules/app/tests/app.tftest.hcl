# R18 / D-74: settings tests for the Fargate proof stack, run with a mock AWS provider (`terraform test`). Nothing is created in AWS: the
# mock provider invents ids and values. `command = apply` is used where an assertion compares generated ids (security group references).

mock_provider "aws" {
  override_data {
    target = data.aws_region.current
    values = { region = "me-south-1" }
  }
  # Apply-time validation needs ARN-shaped ids (synthetic account 111111111111).
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111111111111:role/hl-test-proof-execution" }
  }
  mock_resource "aws_service_discovery_http_namespace" {
    defaults = { arn = "arn:aws:servicediscovery:me-south-1:111111111111:namespace/ns-synthetic0000000" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:me-south-1:111111111111:log-group:/hl/hl-test/proof" }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = { arn = "arn:aws:ecs:me-south-1:111111111111:cluster/hl-test-proof", id = "arn:aws:ecs:me-south-1:111111111111:cluster/hl-test-proof" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:me-south-1:111111111111:task-definition/hl-test:1" }
  }
}

variables {
  name          = "hl-test"
  time_box_ends = "2027-03-31"
  images = {
    api            = "registry.synthetic.example:5000/hl-api@sha256:4734dbe7606bf100cd4b222daab856f23b8d63cc2237ab6d54c27a45ec60bc62"
    "patient-web"  = "111111111111.dkr.ecr.me-south-1.amazonaws.com/hl-patient-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
    "provider-web" = "111111111111.dkr.ecr.me-south-1.amazonaws.com/hl-provider-web@sha256:780f2cda3651aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    "admin-web"    = "111111111111.dkr.ecr.me-south-1.amazonaws.com/hl-admin-web@sha256:e04a07e474b863e0eadcc0c9a71fc132304ef2cd43e13257c200badfaaa5c3c1"
  }
  vpc_id                = "vpc-0123456789abcdef0"
  private_subnet_ids    = ["subnet-0ccccccccccccccc3", "subnet-0ddddddddddddddd4"]
  alb_security_group_id = "sg-0a1b2c3d4e5f60718"
  web_environment = {
    "patient-web"  = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "patient-1" }
    "provider-web" = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "provider-1" }
    "admin-web"    = { TRUSTED_INGRESS_HOPS = "2", INTERNAL_PROXY_KEY_ID = "admin-1" }
  }
  web_secrets = {
    "patient-web"  = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-patient-AbCdEf" }
    "provider-web" = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-provider-AbCdEf" }
    "admin-web"    = { INTERNAL_PROXY_SECRET = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-admin-AbCdEf" }
  }
  api_environment = { AUTH_ISSUER = "https://idp.synthetic.example", AUTH_CLIENT_ID = "hl-api", RATE_LIMIT_MODE = "memory" }
  api_secrets = {
    DATABASE_URL        = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-db-app-AbCdEf"
    AUTH_CLIENT_SECRET  = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-auth-AbCdEf:client_secret::"
    SESSION_SECRET      = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-session-AbCdEf"
    INTERNAL_PROXY_KEYS = "arn:aws:secretsmanager:me-south-1:111111111111:secret:hl-proxy-keys-AbCdEf"
  }
  service_connect_tls = {
    pca_arn  = "arn:aws:acm-pca:me-south-1:111111111111:certificate-authority/00000000-0000-0000-0000-000000000009"
    role_arn = "arn:aws:iam::111111111111:role/hl-ecs-infrastructure"
  }
}

run "images_are_pinned_by_digest_and_run_hardened" {
  command = plan

  assert {
    condition = alltrue([for k, td in aws_ecs_task_definition.this :
    jsondecode(td.container_definitions)[0].image == var.images[k] && can(regex("@sha256:[a-f0-9]{64}$", jsondecode(td.container_definitions)[0].image))])
    error_message = "Every container must run exactly the digest it was given (no tag, no rebuild)."
  }
  assert {
    condition     = alltrue([for td in aws_ecs_task_definition.this : jsondecode(td.container_definitions)[0].user == "1000"])
    error_message = "Every container runs as uid 1000 (node), never root."
  }
  assert {
    condition     = alltrue([for td in aws_ecs_task_definition.this : !try(jsondecode(td.container_definitions)[0].privileged, false)])
    error_message = "No container may be privileged."
  }
  assert {
    condition = alltrue([for td in aws_ecs_task_definition.this :
      jsondecode(td.container_definitions)[0].readonlyRootFilesystem == true &&
    jsondecode(td.container_definitions)[0].linuxParameters.capabilities.drop == ["ALL"]])
    error_message = "Read-only root filesystem and all capabilities dropped on every container."
  }
  assert {
    condition     = alltrue([for td in aws_ecs_task_definition.this : td.requires_compatibilities == toset(["FARGATE"]) && td.network_mode == "awsvpc" && td.task_role_arn == null])
    error_message = "Fargate, awsvpc, and no task role (the app holds no AWS permissions, D-68)."
  }
  assert {
    condition = alltrue([for td in aws_ecs_task_definition.this :
    jsondecode(td.container_definitions)[0].logConfiguration.logDriver == "awslogs" && jsondecode(td.container_definitions)[0].logConfiguration.options["awslogs-group"] == aws_cloudwatch_log_group.app.name])
    error_message = "Every container logs to the proof's CloudWatch log group."
  }
  assert {
    condition     = aws_cloudwatch_log_group.app.retention_in_days == 14
    error_message = "Log retention comes from log_retention_days."
  }
}

run "architecture_variable_is_honoured" {
  command = plan
  variables {
    cpu_architecture = "ARM64"
  }
  assert {
    condition     = alltrue([for td in aws_ecs_task_definition.this : td.runtime_platform[0].cpu_architecture == "ARM64" && td.runtime_platform[0].operating_system_family == "LINUX"])
    error_message = "Every task definition must use the requested CPU architecture."
  }
}

run "architecture_defaults_to_x86_64" {
  command = plan
  assert {
    condition     = alltrue([for td in aws_ecs_task_definition.this : td.runtime_platform[0].cpu_architecture == "X86_64"])
    error_message = "Default architecture is X86_64."
  }
}

run "no_plaintext_secrets_in_environment" {
  command = plan
  assert {
    condition = alltrue(flatten([for td in aws_ecs_task_definition.this : [for e in jsondecode(td.container_definitions)[0].environment :
    !can(regex("(?i)(secret|password|token|_keys?$|database_url)", e.name)) && !can(regex("://[^/@]+:[^/@]*@", e.value))]]))
    error_message = "No secret-like variable and no credential-bearing URL may appear in a container's environment."
  }
  assert {
    condition = alltrue(flatten([for td in aws_ecs_task_definition.this : [for s in jsondecode(td.container_definitions)[0].secrets :
    can(regex("^arn:aws:secretsmanager:", s.valueFrom))]]))
    error_message = "Secrets are injected by Secrets Manager ARN only."
  }
  assert {
    condition     = contains([for s in jsondecode(aws_ecs_task_definition.this["api"].container_definitions)[0].secrets : s.name], "DATABASE_URL")
    error_message = "DATABASE_URL reaches the API as a secret."
  }
}

run "secret_value_in_environment_is_refused" {
  command = plan
  variables {
    api_environment = { SESSION_SECRET = "not-a-real-secret-but-looks-like-one-0123456789" }
  }
  expect_failures = [var.api_environment]
}

run "credential_url_in_environment_is_refused" {
  command = plan
  variables {
    web_environment = { "patient-web" = { UPSTREAM = "https://user:pass@example.invalid" } }
  }
  expect_failures = [var.web_environment]
}

run "tagged_image_is_refused" {
  command = plan
  variables {
    images = {
      api            = "registry.synthetic.example/hl-api:latest"
      "patient-web"  = "registry.synthetic.example/hl-patient-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
      "provider-web" = "registry.synthetic.example/hl-provider-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
      "admin-web"    = "registry.synthetic.example/hl-admin-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
    }
  }
  expect_failures = [var.images]
}

run "tag_plus_digest_is_refused" {
  command = plan
  variables {
    images = {
      api            = "registry.synthetic.example/hl-api:v1@sha256:4734dbe7606bf100cd4b222daab856f23b8d63cc2237ab6d54c27a45ec60bc62"
      "patient-web"  = "registry.synthetic.example/hl-patient-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
      "provider-web" = "registry.synthetic.example/hl-provider-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
      "admin-web"    = "registry.synthetic.example/hl-admin-web@sha256:0e23b1625f5404b7eea6460b1a6162eaca9a98a3cb788f379f7b73d21136e101"
    }
  }
  expect_failures = [var.images]
}

run "invalid_architecture_is_refused" {
  command = plan
  variables {
    cpu_architecture = "arm64"
  }
  expect_failures = [var.cpu_architecture]
}

# Mock apply: the provider invents ids so security-group references can be compared. Nothing is created in AWS.
run "api_reachable_only_from_web_and_web_only_from_alb" {
  command = apply

  assert {
    condition     = aws_vpc_security_group_ingress_rule.api_from_web.security_group_id == aws_security_group.api.id && aws_vpc_security_group_ingress_rule.api_from_web.referenced_security_group_id == aws_security_group.web.id
    error_message = "The API accepts traffic from the web tasks' security group only."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.api_from_web.cidr_ipv4 == null && aws_vpc_security_group_ingress_rule.api_from_web.from_port == 4000 && aws_vpc_security_group_ingress_rule.api_from_web.to_port == 4000
    error_message = "API ingress is port 4000 from the web SG, no CIDR."
  }
  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.web_from_alb) == 3 && alltrue([for r in aws_vpc_security_group_ingress_rule.web_from_alb : r.referenced_security_group_id == var.alb_security_group_id && r.cidr_ipv4 == null && r.security_group_id == aws_security_group.web.id])
    error_message = "The web tasks accept traffic from the edge ALB's security group only."
  }
  assert {
    condition     = alltrue([for s in concat(aws_ecs_service.api, values(aws_ecs_service.web)) : s.network_configuration[0].assign_public_ip == false && s.enable_execute_command == false])
    error_message = "No public IPs and no ECS Exec on any service."
  }
  assert {
    condition     = aws_ecs_service.api[0].service_connect_configuration[0].service[0].tls[0].issuer_cert_authority[0].aws_pca_authority_arn == var.service_connect_tls.pca_arn
    error_message = "Outside proof mode the BFF→API hop uses Service Connect TLS (D-51 (6))."
  }
  assert {
    condition = alltrue([for k, td in aws_ecs_task_definition.this : k == "api" || contains(
    jsondecode(td.container_definitions)[0].environment, { name = "API_INTERNAL_URL", value = "https://api:4000" })]) && alltrue([for s in aws_ecs_service.web : s.service_connect_configuration[0].enabled])
    error_message = "The web apps reach the API only through Service Connect at an https:// URL (the BFF refuses plain http, ADR-0014 E-3)."
  }
}

run "required_tags_on_everything" {
  command = plan
  variables {
    tags = { environment = "staging" }
  }
  assert {
    condition = alltrue(concat(
      [for r in concat(values(aws_ecs_task_definition.this), values(aws_ecs_service.web), aws_ecs_service.api) : r.tags["time_boxed"] == "2027-03-31" && r.tags["managed_by"] == "terraform"],
      [for r in [aws_ecs_cluster.this, aws_cloudwatch_log_group.app, aws_iam_role.execution, aws_security_group.web, aws_security_group.api, aws_service_discovery_http_namespace.this] : r.tags["time_boxed"] == "2027-03-31" && r.tags["component"] == "fargate-proof" && r.tags["environment"] == "staging"],
    ))
    error_message = "Every resource carries the time box and the managed_by/component tags."
  }
  assert {
    condition     = alltrue([for s in concat(values(aws_ecs_service.web), aws_ecs_service.api) : s.propagate_tags == "SERVICE"])
    error_message = "Tasks inherit the service tags."
  }
}

run "time_box_is_required_and_dated" {
  command = plan
  variables {
    time_box_ends = "someday"
  }
  expect_failures = [var.time_box_ends]
}

run "proof_mode_starts_api_without_configuration" {
  command = plan
  variables {
    proof_mode          = true
    service_connect_tls = null
  }
  assert {
    condition     = length(aws_ecs_service.api) == 0
    error_message = "In proof mode the API is started once with run-task, not as a service."
  }
  assert {
    condition     = jsondecode(aws_ecs_task_definition.this["api"].container_definitions)[0].environment == [{ name = "NODE_ENV", value = "production" }]
    error_message = "In proof mode the API task carries NODE_ENV=production only, so it must exit with 'Invalid configuration (fail closed)'."
  }
  assert {
    condition     = length(jsondecode(aws_ecs_task_definition.this["api"].container_definitions)[0].secrets) == 0
    error_message = "In proof mode the API task gets no secrets."
  }
  assert {
    condition     = length(aws_ecs_service.web) == 3 && alltrue([for s in aws_ecs_service.web : length(s.service_connect_configuration) == 0])
    error_message = "The web apps still run as services in proof mode, without Service Connect (no API service to reach)."
  }
}

run "tls_required_outside_proof_mode" {
  command = plan
  variables {
    service_connect_tls = null
  }
  expect_failures = [aws_ecs_service.api]
}
