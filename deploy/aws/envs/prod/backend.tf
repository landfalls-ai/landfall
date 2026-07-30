terraform {
  backend "s3" {
    bucket         = "landfall-terraform-state"
    key            = "prod/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "landfall-terraform-state-locks"
    encrypt        = true
  }
}
