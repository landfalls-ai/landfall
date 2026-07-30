variable "zone_id" {
  type = string
}

variable "name" {
  description = "Fully-qualified record name (e.g. \"api.landfalls.ai\")."
  type        = string
}

variable "ipv4_address" {
  description = "The stable IPv4 address to point at — the app instance's Elastic IP, not its raw (ephemeral) public IP."
  type        = string
}

variable "ttl" {
  type    = number
  default = 300
}
