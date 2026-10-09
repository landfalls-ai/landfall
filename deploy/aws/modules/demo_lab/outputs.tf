output "instance_id" {
  value = aws_instance.lab.id
}

output "public_ip" {
  value = aws_eip.lab.public_ip
}

output "names" {
  value = [for r in aws_route53_record.lab : r.fqdn]
}

output "stopper_function" {
  value = aws_lambda_function.stopper.function_name
}
