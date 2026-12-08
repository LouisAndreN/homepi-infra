# Hourly freshness check of the replicas (ADR 0005). The Pi cannot read or list this bucket, so a
# stopped replication (rule removed, failing, uploads stopped) is only visible from inside backup-vault.
# One Lambda lists the keys of each backup kind, publishes HomePi/Vault StaleKinds, and one alarm
# e-mails when a kind is too old or when the function stops reporting.

variable "alert_email" {
  type        = string
  sensitive   = true
  description = "Receives the vault alarm. Exported from SOPS by awsmgmt, never stored in the repository."
}

locals {
  freshness_name = "homepi-vault-freshness"
}

data "archive_file" "freshness" {
  type        = "zip"
  source_file = "${path.module}/lambda/vault_freshness.py"
  output_path = "${path.module}/.build/vault_freshness.zip"
}

data "aws_iam_policy_document" "freshness_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.backup_vault_account_id]
    }
  }
}

resource "aws_iam_role" "freshness" {
  provider           = aws.vault
  name               = local.freshness_name
  description        = "Lists the vault keys and publishes one metric; cannot read, write or delete an object"
  assume_role_policy = data.aws_iam_policy_document.freshness_trust.json
}

data "aws_iam_policy_document" "freshness" {
  statement {
    sid       = "ListKeysOnly"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.vault.arn]
  }
  statement {
    sid       = "PublishOneNamespace"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"] # PutMetricData has no resource ARN; the namespace condition is the restriction
    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = ["HomePi/Vault"]
    }
  }
  statement {
    sid       = "OwnLogGroup"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.freshness.arn}:*"]
  }
}

resource "aws_iam_role_policy" "freshness" {
  provider = aws.vault
  name     = "list-vault-publish-metric"
  role     = aws_iam_role.freshness.id
  policy   = data.aws_iam_policy_document.freshness.json
}

# Created here so that its retention is set: the one Lambda creates on its own keeps logs forever
resource "aws_cloudwatch_log_group" "freshness" {
  provider          = aws.vault
  name              = "/aws/lambda/${local.freshness_name}"
  retention_in_days = 30
}

resource "aws_lambda_function" "freshness" {
  provider         = aws.vault
  function_name    = local.freshness_name
  description      = "Hourly: newest replica of each backup kind against its age limit (ADR 0005)"
  role             = aws_iam_role.freshness.arn
  runtime          = "python3.13"
  handler          = "vault_freshness.handler"
  filename         = data.archive_file.freshness.output_path
  source_code_hash = data.archive_file.freshness.output_base64sha256
  memory_size      = 128
  timeout          = 60
  environment {
    variables = { VAULT_BUCKET = aws_s3_bucket.vault.id }
  }
  depends_on = [aws_cloudwatch_log_group.freshness, aws_iam_role_policy.freshness]
}

# :40, after the hourly delta (:07) is uploaded (about :13) and replicated (minutes)
resource "aws_cloudwatch_event_rule" "freshness" {
  provider            = aws.vault
  name                = local.freshness_name
  description         = "Runs the vault freshness check every hour"
  schedule_expression = "cron(40 * * * ? *)"
}

resource "aws_cloudwatch_event_target" "freshness" {
  provider = aws.vault
  rule     = aws_cloudwatch_event_rule.freshness.name
  arn      = aws_lambda_function.freshness.arn
}

resource "aws_lambda_permission" "freshness" {
  provider      = aws.vault
  statement_id  = "HourlyScheduleOnly"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.freshness.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.freshness.arn
}

# Not encrypted with KMS: CloudWatch alarms cannot publish to a topic encrypted with the AWS managed
# SNS key, and the messages hold no secret (same choice as homepi-alerts)
resource "aws_sns_topic" "vault_alerts" {
  provider = aws.vault
  name     = "homepi-vault-alerts"
}

data "aws_iam_policy_document" "vault_alerts" {
  statement {
    sid       = "CloudWatchAlarmsOfThisAccountOnly"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.vault_alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.backup_vault_account_id]
    }
  }
}

resource "aws_sns_topic_policy" "vault_alerts" {
  provider = aws.vault
  arn      = aws_sns_topic.vault_alerts.arn
  policy   = data.aws_iam_policy_document.vault_alerts.json
}

# Pending until the link in the confirmation e-mail is clicked
resource "aws_sns_topic_subscription" "vault_alerts" {
  provider  = aws.vault
  topic_arn = aws_sns_topic.vault_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# 2 of the last 3 hours: a kind too old, or no report at all (function failing or not scheduled).
# 2 of 3 rather than 1 of 1 because the current hour has no point until :40.
resource "aws_cloudwatch_metric_alarm" "vault_stale" {
  provider            = aws.vault
  alarm_name          = "homepi-vault-stale"
  alarm_description   = "A backup kind has no recent replica in backup-vault, or the freshness check stopped reporting. Read the last run: aws logs tail /aws/lambda/${local.freshness_name} --since 3h. Then check the replication rule in homepi and the Pi-side Offsite* alerts. Runbook: docs/runbooks/vault-check.md"
  namespace           = "HomePi/Vault"
  metric_name         = "StaleKinds"
  statistic           = "Maximum"
  period              = 3600
  evaluation_periods  = 3
  datapoints_to_alarm = 2
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.vault_alerts.arn]
  ok_actions          = [aws_sns_topic.vault_alerts.arn]
}

output "freshness" {
  value = {
    function = aws_lambda_function.freshness.function_name
    alarm    = aws_cloudwatch_metric_alarm.vault_stale.alarm_name
  }
}
