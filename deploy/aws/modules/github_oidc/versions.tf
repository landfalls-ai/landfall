# Matches deploy/aws/modules/versions.tf, plus the `tls` provider this module's
# data "tls_certificate" needs — no other module under deploy/aws/modules/* uses it.

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.0"
    }
  }
}
