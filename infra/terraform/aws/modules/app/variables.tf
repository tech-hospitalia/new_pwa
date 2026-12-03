variable "name" {
  description = "Deployment name prefix, e.g. hl-staging."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9-]{3,32}$", var.name))
    error_message = "name: 3–32 lowercase letters, digits or hyphens."
  }
}

variable "time_box_ends" {
  description = "Date (YYYY-MM-DD) by which this proof stack is torn down or reviewed (D-67 pattern). Tagged on every resource."
  type        = string
  validation {
    condition     = can(regex("^\\d{4}-\\d{2}-\\d{2}$", var.time_box_ends))
    error_message = "time_box_ends must be a date, YYYY-MM-DD."
  }
}

variable "tags" {
  description = "Extra tags (merged under the module's own: time_boxed, managed_by, component)."
  type        = map(string)
  default     = {}
}

variable "images" {
  description = <<-EOT
    Image per service, by digest only: `repository@sha256:<64 hex>` (no tag). Use the image *index* digest printed by
    scripts/container-portability-check.sh; Fargate picks the manifest for cpu_architecture from that same index (no rebuild).
    Registry-neutral: ECR or any OCI registry (private registries take registry_credentials_secret_arn).
  EOT
  type        = map(string)
  validation {
    condition     = toset(keys(var.images)) == toset(["api", "patient-web", "provider-web", "admin-web"])
    error_message = "images needs exactly the keys api, patient-web, provider-web and admin-web."
  }
  validation {
    condition     = alltrue([for ref in values(var.images) : can(regex("^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?(/[a-z0-9][a-z0-9._-]*)+@sha256:[a-f0-9]{64}$", ref))])
    error_message = "Every image must be referenced by digest only: registry/repository@sha256:<64 lowercase hex>, without a tag."
  }
}

variable "registry_credentials_secret_arn" {
  description = "Secrets Manager secret with {\"username\",\"password\"} for a private non-ECR registry; null for ECR or a public registry."
  type        = string
  default     = null
  validation {
    condition     = var.registry_credentials_secret_arn == null || can(regex("^arn:aws[a-z-]*:secretsmanager:", var.registry_credentials_secret_arn))
    error_message = "registry_credentials_secret_arn must be a Secrets Manager ARN."
  }
}

variable "cpu_architecture" {
  description = "Fargate CPU architecture. Apply once with X86_64 and once with ARM64 to prove both manifests of the same index."
  type        = string
  default     = "X86_64"
  validation {
    condition     = contains(["X86_64", "ARM64"], var.cpu_architecture)
    error_message = "cpu_architecture must be X86_64 or ARM64."
  }
}

variable "task_size" {
  description = "Fargate task size (one valid Fargate CPU/memory pair) for every task. 256/512 suits the proof; outside proof_mode the Service Connect proxy shares the task, so size up (e.g. 512/1024) after measuring."
  type        = object({ cpu = number, memory = number })
  default     = { cpu = 256, memory = 512 }
}

variable "vpc_id" {
  description = "VPC of the tasks (the same VPC as the edge ALB)."
  type        = string
}

variable "private_subnet_ids" {
  description = "Private subnets for the tasks (no public IPs). They need a route to the registry, CloudWatch Logs and Secrets Manager (NAT or VPC endpoints)."
  type        = list(string)
  validation {
    condition     = length(var.private_subnet_ids) >= 1
    error_message = "At least one private subnet is required (two in different Availability Zones recommended)."
  }
}

variable "alb_security_group_id" {
  description = "Security group of the edge ALB (modules/edge). The only source allowed into the web tasks. null = no ingress at all (digest proof without the ALB)."
  type        = string
  default     = null
}

variable "web_target_group_arns" {
  description = "Optional ALB target group per web app (keys patient-web, provider-web, admin-web), e.g. from modules/edge. Empty = services run without the ALB."
  type        = map(string)
  default     = {}
}

variable "web_ports" {
  description = "Container port per web app; must match the edge module's web_target_ports (patient 3000, provider 3001, admin 3002)."
  type        = map(number)
  default     = { "patient-web" = 3000, "provider-web" = 3001, "admin-web" = 3002 }
}

variable "api_egress" {
  description = "Extra egress from the API tasks (PostgreSQL, Valkey…), e.g. { description = \"RDS\", port = 5432, cidr = \"10.0.0.0/16\" }. HTTPS 443 is always allowed."
  type        = list(object({ description = string, port = number, cidr = string }))
  default     = []
}

# Configuration: plain settings in *_environment, every secret as a Secrets Manager ARN in *_secrets. Names that look like secrets and values
# with embedded credentials are refused in *_environment (no secret values in Terraform or in the task definition).
variable "api_environment" {
  description = "Non-secret API settings (the module sets NODE_ENV, API_HOST and API_PORT). Ignored in proof_mode."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k, v in var.api_environment : !can(regex("(?i)(secret|password|passwd|token|credential|private|_keys?$|database_url|store_url)", k)) && !can(regex("://[^/@\\s]+:[^/@\\s]*@", v))])
    error_message = "api_environment must not carry secrets (secret-like names or URLs with credentials): use api_secrets with a Secrets Manager ARN."
  }
}

variable "api_secrets" {
  description = "API secrets: variable name → Secrets Manager ARN (optionally with :json-key:: suffix), e.g. DATABASE_URL, AUTH_CLIENT_SECRET, SESSION_SECRET, INTERNAL_PROXY_KEYS. Ignored in proof_mode."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for v in values(var.api_secrets) : can(regex("^arn:aws[a-z-]*:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:", v))])
    error_message = "api_secrets values must be Secrets Manager ARNs, never secret values."
  }
}

variable "web_environment" {
  description = "Non-secret settings per web app (keys patient-web, provider-web, admin-web), e.g. TRUSTED_INGRESS_HOPS, INTERNAL_PROXY_KEY_ID. The module sets NODE_ENV, PORT and API_INTERNAL_URL."
  type        = map(map(string))
  default     = {}
  validation {
    condition     = alltrue(flatten([for app, env in var.web_environment : [for k, v in env : !can(regex("(?i)(secret|password|passwd|token|credential|private|_keys?$|database_url|store_url)", k)) && !can(regex("://[^/@\\s]+:[^/@\\s]*@", v))]]))
    error_message = "web_environment must not carry secrets (secret-like names or URLs with credentials): use web_secrets with a Secrets Manager ARN."
  }
}

variable "web_secrets" {
  description = "Secrets per web app: variable name → Secrets Manager ARN, e.g. INTERNAL_PROXY_SECRET (one secret per surface, D-51 (8))."
  type        = map(map(string))
  default     = {}
  validation {
    condition     = alltrue(flatten([for app, s in var.web_secrets : [for v in values(s) : can(regex("^arn:aws[a-z-]*:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:", v))]]))
    error_message = "web_secrets values must be Secrets Manager ARNs, never secret values."
  }
}

variable "secrets_kms_key_arns" {
  description = "Customer-managed KMS keys that encrypt the referenced secrets (the execution role may decrypt with them only)."
  type        = list(string)
  default     = []
}

variable "service_connect_tls" {
  description = <<-EOT
    D-51 (6): TLS for the BFF→API hop through ECS Service Connect — an AWS Private CA and the ECS infrastructure role that may use it.
    Required outside proof_mode (the web apps only accept an https:// API_INTERNAL_URL). null in proof_mode: the web apps then start and
    answer /healthz, but a real BFF→API call would fail (the proof does not make one).
  EOT
  type        = object({ pca_arn = string, role_arn = string })
  default     = null
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the proof's log group."
  type        = number
  default     = 14
  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "log_retention_days must be a CloudWatch Logs retention value (1, 3, 5, 7, 14, 30, 60, 90, …)."
  }
}

variable "desired_count" {
  description = "Tasks per service (1 for the proof)."
  type        = number
  default     = 1
}

variable "proof_mode" {
  description = <<-EOT
    true: the API task definition carries no database or other configuration (NODE_ENV=production only) and no API service is created;
    the runbook starts it once with `aws ecs run-task` and expects it to exit non-zero logging "Invalid configuration (fail closed)".
    The web services run normally (/healthz). false: the API runs as a service with api_environment/api_secrets and Service Connect TLS.
  EOT
  type        = bool
  default     = false
}
