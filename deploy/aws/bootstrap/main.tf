# Bootstrap: the Terraform remote-state backend itself (S3 bucket + DynamoDB lock table).
#
# This is the one root in deploy/aws that does NOT use the S3 backend it creates — it can't
# reference a backend that doesn't exist yet. Apply this once per AWS account (its own local
# state file, `deploy/aws/bootstrap/terraform.tfstate`, may be committed or kept safe separately —
# it only describes the state bucket itself, not any application infrastructure).
#
# Usage:
#   cd deploy/aws/bootstrap && terraform init && terraform apply
# Then every other root (envs/shared, envs/dev, envs/prod) points its backend "s3" block at the
# bucket/table this creates (see each root's backend.tf).

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      project   = "landfall"
      component = "terraform-state-backend"
      managedBy = "terraform"
    }
  }
}

variable "aws_region" {
  description = "AWS region for the state backend."
  type        = string
  default     = "us-east-1"
}

variable "state_bucket_name" {
  description = "Globally-unique S3 bucket name for Terraform state. Must be set explicitly (S3 bucket names are global)."
  type        = string
}

resource "aws_s3_bucket" "state" {
  bucket = var.state_bucket_name

  # Deliberately no force_destroy: state history should not be casually deletable.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_dynamodb_table" "lock" {
  name         = "${var.state_bucket_name}-locks"
  billing_mode = "PAY_PER_REQUEST" # no fixed cost — this table sees only apply-time traffic
  hash_key     = "LockID"

  attribute {
    name = "LockID"
    type = "S"
  }
}

output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

output "lock_table" {
  value = aws_dynamodb_table.lock.name
}
