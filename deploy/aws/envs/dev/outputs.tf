output "app_url" {
  value = "https://dev.landfalls.ai"
}

output "api_url" {
  value = "https://api-dev.landfalls.ai"
}

output "instance_id" {
  value = module.app_instance.instance_id
}
