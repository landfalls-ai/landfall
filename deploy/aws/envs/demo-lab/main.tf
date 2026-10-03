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

module "lab" {
  source  = "../../modules/demo_lab"
  zone_id = data.aws_route53_zone.main.zone_id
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
