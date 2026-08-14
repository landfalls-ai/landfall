terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    # Only the Datadog AWS metrics integration uses this. Log shipping needs no Datadog provider
    # at all, which is why that module is separate.
    datadog = {
      source  = "DataDog/datadog"
      version = "~> 4.0"
    }
  }
}
