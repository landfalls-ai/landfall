output "lambda_function_name" {
  value = aws_lambda_function.cost_report.function_name
}

output "ses_domain_verification_status" {
  description = "SES domain identity verification status (should settle to 'Success' once the TXT record propagates)."
  value       = aws_ses_domain_identity_verification.this.id
}
