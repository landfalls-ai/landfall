# DNS module — research.md Decision 7: ONE Route 53 hosted zone for landfalls.ai, shared by both
# environments. This module is instantiated exactly once, in deploy/aws/envs/shared/ — instantiating
# it again in envs/dev or envs/prod would try to create the same zone twice.

resource "aws_route53_zone" "this" {
  name = var.domain_name

  tags = {
    project = "landfall"
  }
}
