output "alb_dns_name" {
  description = "ALB DNS name (CloudFront's origin; not for direct use — it refuses requests without the origin-verify header)."
  value       = aws_lb.web.dns_name
}

output "distribution_domains" {
  description = "CloudFront domain per tenant, for the tenants' DNS records."
  value       = { for k, d in aws_cloudfront_distribution.tenant : k => d.domain_name }
}
