# Canonical provider/version pinning for every module under deploy/aws/modules/* — matches
# deploy/aws/modules/versions.tf exactly (this module only uses the aws provider, so no deviation
# comment is needed, unlike app_instance/versions.tf's null-provider addition).

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}
