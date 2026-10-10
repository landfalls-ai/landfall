variable "name" {
  description = "Name prefix for every lab resource."
  type        = string
  default     = "landfall-demo-lab"
}

variable "zone_id" {
  description = "The landfalls.ai hosted zone; the lab's names are written there."
  type        = string
}

variable "domain_name" {
  type    = string
  default = "landfalls.ai"
}

variable "ami_id" {
  # Pinned like modules/app_instance: AL2023 x86_64 (not Minimal), al2023-ami-2023.12.20260930.0-kernel-6.18-x86_64.
  # Bump with: aws ec2 describe-images --owners amazon --filters
  # "Name=name,Values=al2023-ami-2023*-x86_64" --query 'sort_by(Images,&CreationDate)[-1]'
  type    = string
  default = "ami-0d27e0fb3bac4d724"
}

variable "instance_type" {
  # The account is on AWS's Free plan, which refuses every type outside its eligible list
  # (describe-instance-types --filters Name=free-tier-eligible,Values=true). m7i-flex.large is the
  # largest there: 2 vCPU, 8 GiB, x86_64. The plan's t4g.xlarge needs the paid upgrade.
  type    = string
  default = "m7i-flex.large"
}

variable "public_cidrs" {
  description = "Who may reach the lab's Kubernetes API (6443) and MySQL (3306). Public by the operator's decision for demos (plan Build v1); both require TLS and per-person credentials."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "max_hours" {
  description = "The stale-lab stopper stops the instance this many hours after its last start, unless its landfall:keep-until tag is later."
  type        = number
  default     = 4
}

variable "idle_minutes" {
  description = "And stops it sooner when CPU has stayed under 3% for this long."
  type        = number
  default     = 45
}

variable "observability_vpc_id" {
  description = "The production VPC holding the observability instance. Empty = no observability peering (the lab stays alone in its VPC)."
  type        = string
  default     = ""
}

variable "observability_private_ip" {
  description = "The observability instance's private address: the only host the lab routes to over the peering, and what lab.sh's `observe` pushes telemetry to."
  type        = string
  default     = ""
}

variable "peering_name" {
  type    = string
  default = "landfall-demo-lab-to-landfall-dev"
}
