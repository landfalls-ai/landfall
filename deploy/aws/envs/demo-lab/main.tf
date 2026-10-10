# The demo lab (specs/20261003-040000-demo-lab, plan "Build v1"), in the existing account and its own VPC.
# Operated with demos/lab/lab.sh (up, down, status, ...); `lab down` stops the instance and the
# stale-lab stopper does it anyway after max_hours. No image build happens on apply.

provider "aws" {
  region = "us-east-1"

  default_tags {
    tags = {
      project   = "landfall"
      managedBy = "terraform"
      root      = "demo-lab"
    }
  }
}

data "aws_route53_zone" "main" {
  name = "landfalls.ai."
}

# 20261010-lab-observability: the production VPC and the observability instance in it, found by name
# (they belong to envs/dev's state). Both lookups must succeed for the peering to be planned; a
# plan that cannot find them fails loudly rather than peering to the wrong thing.
data "aws_vpc" "production" {
  tags = { Name = "landfall-dev-vpc" }
}

data "aws_instance" "observability" {
  filter {
    name   = "tag:Name"
    values = ["landfall-dev-observability"]
  }
  filter {
    name   = "instance-state-name"
    values = ["running"]
  }
}

module "lab" {
  source                   = "../../modules/demo_lab"
  zone_id                  = data.aws_route53_zone.main.zone_id
  observability_vpc_id     = data.aws_vpc.production.id
  observability_private_ip = data.aws_instance.observability.private_ip
}

output "instance_id" {
  value = module.lab.instance_id
}

output "public_ip" {
  value = module.lab.public_ip
}

output "names" {
  value = module.lab.names
}

output "observability_peering_id" {
  value = module.lab.observability_peering_id
}
