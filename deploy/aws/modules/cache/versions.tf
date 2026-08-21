# Canonical provider/version pinning — keep identical to modules/versions.tf (see that file's
# header for why every module directory needs its own copy).

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}
