# Daily drift check of this root (roadmap D1, ADR 0002). Every morning GitHub Actions plans main in the
# environment aws-drift, which needs no approval but accepts only the branch main, so it runs only code
# that I reviewed and shipped. The role homepi-ci-drift reads like homepi-ci-plan and may write one
# thing: the number of planned changes, in the namespace HomePi/Terraform. Two alarms on that metric
# mail the existing alerts topic: drift (changes > 0) and silence (no check for two days).

locals {
  ci_drift_subject    = "repo:${local.github_repository}:environment:aws-drift"
  terraform_namespace = "HomePi/Terraform"
}

data "aws_iam_policy_document" "ci_drift_trust" {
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
    # Exact match on the aws-drift environment; GitHub lets only main deploy to it
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.ci_drift_subject]
    }
  }
}

resource "aws_iam_role" "ci_drift" {
  name                 = "homepi-ci-drift"
  description          = "GitHub Actions daily terraform plan of terraform/aws/homepi on main (read-only, aws-drift environment)"
  assume_role_policy   = data.aws_iam_policy_document.ci_drift_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "ci_drift_read" {
  role       = aws_iam_role.ci_drift.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Same limits as the plan role: configuration yes, data no
resource "aws_iam_role_policy" "ci_drift_limits" {
  name   = "plan-limits"
  role   = aws_iam_role.ci_drift.id
  policy = data.aws_iam_policy_document.ci_plan_limits.json
}

data "aws_iam_policy_document" "ci_drift_metric" {
  statement {
    sid       = "PublishTheDriftCount"
    effect    = "Allow"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = [local.terraform_namespace]
    }
  }
}

resource "aws_iam_role_policy" "ci_drift_metric" {
  name   = "drift-metric"
  role   = aws_iam_role.ci_drift.id
  policy = data.aws_iam_policy_document.ci_drift_metric.json
}

resource "aws_cloudwatch_metric_alarm" "terraform_drift" {
  alarm_name          = "homepi-terraform-drift"
  alarm_description   = "The daily plan of terraform/aws/homepi on main has changes: AWS differs from the code (a change made by hand, or code merged but not applied). See the job summary of the last terraform-plan run, then apply from the laptop or revert the change."
  namespace           = local.terraform_namespace
  metric_name         = "PlannedChanges"
  dimensions          = { root = "homepi" }
  statistic           = "Maximum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# A plan that fails, or a schedule that stops, publishes nothing: two days without a value is an alarm
resource "aws_cloudwatch_metric_alarm" "terraform_drift_silent" {
  alarm_name          = "homepi-terraform-drift-check-silent"
  alarm_description   = "No daily plan of terraform/aws/homepi for two days: the terraform-plan workflow failed or its schedule stopped (GitHub disables schedules after 60 days without activity in a public repository)."
  namespace           = local.terraform_namespace
  metric_name         = "PlannedChanges"
  dimensions          = { root = "homepi" }
  statistic           = "SampleCount"
  period              = 86400
  evaluation_periods  = 2
  datapoints_to_alarm = 2
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

output "ci_drift_role_name" {
  value       = aws_iam_role.ci_drift.name
  description = "Role of the scheduled plan; the workflow builds the ARN from this name and the account ID secret"
}
