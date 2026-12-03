variable "region" {
  description = <<-EOT
    The one place the AWS region is set (D-67). Bahrain (me-south-1) for staging now. Moving to a KSA region later is a change of this
    value plus a re-provision (see infra/terraform/README.md, "Changing region") — not a redesign.
  EOT
  type        = string
  default     = "me-south-1"
  validation {
    condition     = can(regex("^[a-z]{2}-[a-z]+-[0-9]$", var.region))
    error_message = "region must be an AWS region code, e.g. me-south-1."
  }
}

variable "time_box_ends" {
  description = "Date (YYYY-MM-DD) when this provisional staging must be reviewed or torn down (D-67: explicitly time-boxed)."
  type        = string
  validation {
    condition     = can(regex("^\\d{4}-\\d{2}-\\d{2}$", var.time_box_ends))
    error_message = "time_box_ends must be a date, YYYY-MM-DD."
  }
}

variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "alb_certificate_arn" { type = string }
variable "origin_domain_name" { type = string }
variable "origin_verify_secret_arn" { type = string }
variable "tenants" {
  type = map(object({
    domains             = list(string)
    acm_certificate_arn = string
  }))
}

variable "fargate_proof" {
  description = <<-EOT
    R18 Fargate proof (docs/runbooks/fargate-proof.md); null = not deployed. images are `repository@sha256:…` index digests from
    scripts/container-portability-check.sh; cpu_architecture X86_64 or ARM64; web_secrets hold Secrets Manager ARNs only.
  EOT
  type = object({
    images             = map(string)
    private_subnet_ids = list(string)
    cpu_architecture   = optional(string, "X86_64")
    web_environment    = optional(map(map(string)), {})
    web_secrets        = map(map(string))
    log_retention_days = optional(number, 7)
  })
  default = null
}
