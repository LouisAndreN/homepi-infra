# Public demo of the dashboard (ADR 0004): a static build with fictional data, in its own `demo` account
# (OU Workloads, under the homepi-guardrails SCP). Nothing here can reach the Pi, its data or the other
# accounts. Applied from the laptop (SSO, management account), like org, logging and vault.
terraform {
  required_version = "~> 1.17.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.71.0"
    }
  }
  backend "s3" {
    key          = "demo/terraform.tfstate"
    region       = "ap-northeast-1"
    use_lockfile = true
    encrypt      = true
  }
}

variable "management_account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.management_account_id))
    error_message = "Run awsmgmt first."
  }
}

variable "demo_account_id" {
  type        = string
  description = "Created by terraform/aws/org (aws_organizations_account.demo)."
  validation {
    condition     = can(regex("^[0-9]{12}$", var.demo_account_id))
    error_message = "Apply terraform/aws/org first, then export TF_VAR_demo_account_id (docs/runbooks/demo.md)."
  }
}

variable "parent_zone_name" {
  type        = string
  description = "The registered domain, whose hosted zone Route 53 created in the management account (example.com)."
  validation {
    condition     = can(regex("^([a-z0-9-]+\\.)+[a-z]{2,}$", var.parent_zone_name))
    error_message = "A domain name without trailing dot, such as example.com."
  }
}

variable "demo_subdomain" {
  type        = string
  description = "Label of the demo under the domain: homepi -> homepi.example.com (one label per public project)."
  default     = "homepi"
}

locals {
  demo_domain = "${var.demo_subdomain}.${var.parent_zone_name}"
  bucket      = "homepi-demo-${var.demo_account_id}"
  # The same immutable owner and repository IDs as terraform/aws/homepi/ci_oidc.tf
  github_repository = "LouisAndreN@98156736/homepi-infra@1436961429"
  # Only a job of the `demo` GitHub environment (restricted to v* tags) may deploy
  deploy_subject = "repo:${local.github_repository}:environment:demo"
  tags = {
    project    = "homepi"
    managed_by = "terraform"
    repository = "homepi-infra"
    component  = "demo"
  }
}

# The parent zone (domain registered with Route 53) lives in the management account
provider "aws" {
  region              = "ap-northeast-1"
  allowed_account_ids = [var.management_account_id]
  default_tags {
    tags = local.tags
  }
}

provider "aws" {
  alias               = "demo"
  region              = "ap-northeast-1"
  allowed_account_ids = [var.demo_account_id]
  assume_role {
    role_arn     = "arn:aws:iam::${var.demo_account_id}:role/OrganizationAccountAccessRole"
    session_name = "terraform-demo"
  }
  default_tags {
    tags = local.tags
  }
}

# CloudFront takes its certificate from ACM in us-east-1 only (the SCP allows ACM there, nothing else)
provider "aws" {
  alias               = "demo_us_east_1"
  region              = "us-east-1"
  allowed_account_ids = [var.demo_account_id]
  assume_role {
    role_arn     = "arn:aws:iam::${var.demo_account_id}:role/OrganizationAccountAccessRole"
    session_name = "terraform-demo"
  }
  default_tags {
    tags = local.tags
  }
}
