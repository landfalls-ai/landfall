# Canonical provider/version pinning for every module under deploy/aws/modules/*.
#
# Terraform has no cross-directory "include" — each module directory needs its own copy of this
# block (required as of Terraform 0.13+ for any module that uses a provider). This file is the
# source of truth for what that copy should say; keep every module's own versions.tf identical to
# this one. The actual provider CONFIGURATION (region, credentials, default_tags) lives only in
# the root modules (deploy/aws/envs/{shared,dev,prod}/, deploy/aws/bootstrap/) — child modules
# never configure a provider, only declare which one(s) they need.

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}
