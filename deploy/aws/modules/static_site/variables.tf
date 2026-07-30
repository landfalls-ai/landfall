variable "environment" {
  type = string
}

variable "site_name" {
  description = "Which app this instance serves — used for tagging/naming only (e.g. \"web\", \"marketing\")."
  type        = string
}

variable "domain_name" {
  description = "Fully-qualified domain this site is served at (e.g. \"app.landfalls.ai\", \"landfalls.ai\")."
  type        = string
}

variable "route53_zone_id" {
  description = "Zone ID of the shared landfalls.ai hosted zone (from envs/shared's dns module output)."
  type        = string
}

variable "additional_aliases" {
  description = "Extra CloudFront aliases (e.g. [\"www.landfalls.ai\"] alongside \"landfalls.ai\")."
  type        = list(string)
  default     = []
}
