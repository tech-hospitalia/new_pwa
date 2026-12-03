variable "name" {
  description = "Deployment name prefix, e.g. hospitalia-eg-staging."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9-]{3,32}$", var.name))
    error_message = "name: 3–32 lowercase letters, digits or hyphens."
  }
}

variable "vpc_id" {
  description = "VPC that hosts the ALB and the web services."
  type        = string
}

variable "public_subnet_ids" {
  description = "Subnets for the internet-facing ALB (it accepts CloudFront only, see security group and listener rules)."
  type        = list(string)
  validation {
    condition     = length(var.public_subnet_ids) >= 2
    error_message = "An ALB needs at least two subnets in different Availability Zones."
  }
}

variable "alb_certificate_arn" {
  description = "ACM certificate (in the ALB's region) for the CloudFront → ALB HTTPS hop."
  type        = string
}

variable "origin_domain_name" {
  description = "DNS name CloudFront uses to reach the ALB over HTTPS (must match alb_certificate_arn)."
  type        = string
}

variable "origin_verify_secret_arn" {
  description = "Secrets Manager secret holding the origin-verify header value shared by CloudFront and the ALB (never a literal in code)."
  type        = string
}

variable "tenants" {
  description = <<-EOT
    One entry per tenant: its verified domains (patient, provider and admin hosts) and the ACM certificate in us-east-1 that covers
    them. Only domains already verified in the application (F01, DNS TXT) belong here; one CloudFront distribution per tenant.
  EOT
  type = map(object({
    domains             = list(string)
    acm_certificate_arn = string
  }))
  validation {
    condition     = alltrue([for t in values(var.tenants) : length(t.domains) > 0 && can(regex("^arn:aws:acm:us-east-1:", t.acm_certificate_arn))])
    error_message = "Each tenant needs at least one domain and an ACM certificate in us-east-1 (CloudFront requirement)."
  }
}

variable "web_target_ports" {
  description = "Container ports of the three web apps (behind the ALB)."
  type = object({
    patient  = number
    provider = number
    admin    = number
  })
  default = { patient = 3000, provider = 3001, admin = 3002 }
}
