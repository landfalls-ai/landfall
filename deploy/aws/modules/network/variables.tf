variable "environment" {
  description = "Environment name (dev | prod) — used for tagging and naming only."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block for this environment's VPC. Dev and prod each get their own VPC — no peering."
  type        = string
  default     = "10.0.0.0/16"
}

variable "public_subnet_cidr" {
  description = "CIDR for the single public subnet the app instance lives in."
  type        = string
  default     = "10.0.1.0/24"
}

variable "private_subnet_cidrs" {
  description = <<-EOT
    CIDRs for the private (database) subnets. RDS DB Subnet Groups require subnets spanning at
    least two Availability Zones even for a single-AZ instance, so this needs two entries even
    though only one AZ actually holds a running database (research.md Decision 2/5).
  EOT
  type        = list(string)
  default     = ["10.0.10.0/24", "10.0.11.0/24"]
}
