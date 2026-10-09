# Points at the bucket/table deploy/aws/bootstrap creates. If you changed state_bucket_name at
# bootstrap time, update `bucket` (and the -locks table name) here to match.
terraform {
  backend "s3" {
    bucket         = "landfall-terraform-state-692539599137"
    key            = "demo-lab/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "landfall-terraform-state-692539599137-locks"
    encrypt        = true
  }
}
