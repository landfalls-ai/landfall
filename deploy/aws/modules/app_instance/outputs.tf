output "instance_id" {
  value = aws_instance.app.id
}

output "public_ip" {
  description = "The stable Elastic IP — point DNS records at this, not the raw instance IP."
  value       = aws_eip.app.public_ip
}

output "instance_role_arn" {
  value = aws_iam_role.instance.arn
}
