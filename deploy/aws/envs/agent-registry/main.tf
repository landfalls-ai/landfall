# The public registry for the Landfall agents (specs/20261003-020000-k8s-cluster-agent,
# specs/20261003-030000-mysql-signals) and the demo lab's shop (specs/20261003-040000-demo-lab).
# ECR Public, so a customer's cluster pulls the agent and its Helm chart with no registry
# credentials, the same as the install commands Landfall prints. Images only; the source stays in
# the private agent repositories. ECR Public exists only in us-east-1.

provider "aws" {
  region = "us-east-1"

  default_tags {
    tags = {
      project   = "landfall"
      managedBy = "terraform"
      root      = "agent-registry"
    }
  }
}

locals {
  repositories = {
    "landfall-cluster-agent" = {
      about = "The Landfall Kubernetes agent: an OpenTelemetry Collector distribution that runs in your cluster, dials out to Landfall and answers read-only questions for incidents the cluster is part of."
      arch  = ["ARM 64", "x86-64"]
      os    = ["Linux"]
    }
    "landfall-mysql-agent" = {
      about = "The Landfall MySQL agent: runs next to your databases, dials out to Landfall and answers read-only questions about schema changes, errors and statements for incidents the database is part of."
      arch  = ["ARM 64", "x86-64"]
      os    = ["Linux"]
    }
    "charts/landfall-agent" = {
      about = "Helm chart for the Landfall Kubernetes agent."
      arch  = []
      os    = []
    }
    "charts/landfall-mysql-agent" = {
      about = "Helm chart for the Landfall MySQL agent."
      arch  = []
      os    = []
    }
    "landfall-lab-shop" = {
      about = "The demo lab's sample shop. Not a product; used in Landfall demos."
      arch  = ["ARM 64", "x86-64"]
      os    = ["Linux"]
    }
  }
}

resource "aws_ecrpublic_repository" "this" {
  for_each        = local.repositories
  repository_name = each.key

  catalog_data {
    about_text        = each.value.about
    description       = each.value.about
    architectures     = each.value.arch
    operating_systems = each.value.os
  }
}
