# This module, unlike modules/datadog_logs, DOES need the `datadog` provider: it creates state on
# Datadog's side (the AWS account registration), which is not something an AWS API call can do.
#
# That is also why it is a separate module rather than more of datadog_logs. Log shipping stays
# provider-free and credential-free in Terraform; only this module obliges the root to configure a
# Datadog provider and hold an application key.

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    datadog = {
      source  = "DataDog/datadog"
      version = "~> 4.0"
    }
  }
}
