# GitHub Actions reads this account to plan pull requests (roadmap D1, ADR 0002). No AWS key is stored
# in GitHub: the workflow exchanges its short-lived OIDC token for one hour of the read-only role
# homepi-ci-plan. The role trusts one repository and one GitHub environment, aws-plan, which needs my
# approval before the job starts. Apply stays on the laptop (SSO); no role here can change anything.

locals {
  # GitHub puts the immutable IDs of the owner and of the repository in the subject (seen in
  # CloudTrail on 2026-11-30). A repository deleted and created again under the same name, or a
  # renamed account, gets other IDs and no longer matches.
  github_repository = "LouisAndreN@98156736/homepi-infra@1436961429"
  # The subject of a job that runs in the aws-plan environment
  ci_plan_subject = "repo:${local.github_repository}:environment:aws-plan"
  state_bucket    = "homepi-tfstate-${var.homepi_account_id}"
}

# AWS checks the GitHub certificate chain itself for this issuer: no thumbprint to pin
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "ci_plan_trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    # Exact match: another repository, a fork, a branch or a job outside aws-plan is refused
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.ci_plan_subject]
    }
  }
}

resource "aws_iam_role" "ci_plan" {
  name                 = "homepi-ci-plan"
  description          = "GitHub Actions terraform plan of terraform/aws/homepi (read-only, aws-plan environment)"
  assume_role_policy   = data.aws_iam_policy_document.ci_plan_trust.json
  max_session_duration = 3600
}

# Read the configuration of every resource, as terraform plan needs
resource "aws_iam_role_policy_attachment" "ci_plan_read" {
  role       = aws_iam_role.ci_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# ReadOnlyAccess also reads data. The plan only needs configuration, so data is denied: objects in any
# bucket except the state of this root, log events, parameters and secrets, decryption.
data "aws_iam_policy_document" "ci_plan_limits" {
  statement {
    sid       = "ReadThisState"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::${local.state_bucket}/homepi/terraform.tfstate"]
  }
  # Terraform reads the Roles Anywhere trust anchor and profile of this root
  statement {
    sid    = "ReadRolesAnywhere"
    effect = "Allow"
    actions = [
      "rolesanywhere:Get*",
      "rolesanywhere:List*",
    ]
    resources = ["*"]
  }
  statement {
    sid    = "NoDataExceptTheState"
    effect = "Deny"
    actions = [
      "s3:GetObject",
      "s3:GetObjectVersion",
      "s3:GetObjectAttributes",
      "s3:GetObjectTorrent",
    ]
    not_resources = ["arn:aws:s3:::${local.state_bucket}/homepi/terraform.tfstate"]
  }
  statement {
    sid    = "NoLogsSecretsOrKeys"
    effect = "Deny"
    actions = [
      "logs:GetLogEvents",
      "logs:FilterLogEvents",
      "logs:StartQuery",
      "logs:GetQueryResults",
      "secretsmanager:GetSecretValue",
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
      "kms:Decrypt",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "ci_plan_limits" {
  name   = "plan-limits"
  role   = aws_iam_role.ci_plan.id
  policy = data.aws_iam_policy_document.ci_plan_limits.json
}

output "ci_plan_role_name" {
  value       = aws_iam_role.ci_plan.name
  description = "The workflow builds the ARN from this name and the account ID secret"
}
