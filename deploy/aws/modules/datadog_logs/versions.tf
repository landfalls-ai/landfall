# Identical to deploy/aws/modules/versions.tf — this module deliberately needs NO `datadog`
# provider.
#
# That is the load-bearing property of this module, not an oversight. Shipping CloudWatch logs to
# Datadog is done entirely with AWS resources (a Lambda, a permission, a subscription filter); the
# Datadog API key reaches the Lambda at RUNTIME out of SSM Parameter Store. So Terraform never
# holds a Datadog credential, `terraform init` gains no new provider, and a plan in an environment
# where this module is switched off is byte-identical to a plan before the module existed.
#
# The separate Datadog AWS *metrics/resource* integration DOES need the `datadog` provider (it
# creates state on Datadog's side). It is intentionally not part of this module — see main.tf's
# "What this module deliberately does not do".

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}
