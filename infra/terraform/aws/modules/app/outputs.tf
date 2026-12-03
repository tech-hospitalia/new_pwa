output "cluster_name" {
  description = "ECS cluster of the proof (for aws ecs describe-tasks / run-task)."
  value       = aws_ecs_cluster.this.name
}

output "task_definition_arns" {
  description = "Task definition per service (api, patient-web, provider-web, admin-web)."
  value       = { for k, td in aws_ecs_task_definition.this : k => td.arn }
}

output "service_names" {
  description = "ECS services created (no api service in proof_mode)."
  value       = concat([for s in aws_ecs_service.api : s.name], [for s in aws_ecs_service.web : s.name])
}

output "security_group_ids" {
  description = "Security groups of the web and API tasks (needed by aws ecs run-task in proof_mode)."
  value       = { web = aws_security_group.web.id, api = aws_security_group.api.id }
}

output "log_group_name" {
  description = "CloudWatch Logs group of every container (stream prefix = service name)."
  value       = aws_cloudwatch_log_group.app.name
}
