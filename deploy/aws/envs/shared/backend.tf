# Points at the bucket/table deploy/aws/bootstrap creates. If you changed state_bucket_name at
# bootstrap time, update `bucket` (and the -locks table name) here to match.
terraform {
  backend "s3" {
    bucket         = "landfall-terraform-state"
    key            = "shared/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "landfall-terraform-state-locks"
    encrypt        = true
  }
}
