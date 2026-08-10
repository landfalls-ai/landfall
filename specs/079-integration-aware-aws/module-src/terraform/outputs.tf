output "role_arn" {
  description = "Paste this into the Landfall integrations wizard as the Role ARN."
  value       = aws_iam_role.landfall_readonly.arn
}
