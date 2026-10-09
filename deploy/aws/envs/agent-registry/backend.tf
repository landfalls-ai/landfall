terraform {
  backend "s3" {
    bucket         = "landfall-terraform-state-692539599137"
    key            = "agent-registry/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "landfall-terraform-state-692539599137-locks"
    encrypt        = true
  }
}
