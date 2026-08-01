# Deviates from the canonical deploy/aws/modules/versions.tf: this module also uses the null
# provider (images.tf's build/push null_resource), exactly like modules/app_instance.

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    null = {
      source  = "hashicorp/null"
      version = "~> 3.2"
    }
  }
}
