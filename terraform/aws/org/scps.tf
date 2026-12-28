# Service control policies (roadmap D4). They never apply to the management account. Attached to the
# two OUs, so every member account gets them. Each rule is tested with a call that must be denied.

data "aws_iam_policy_document" "guardrails" {
  # An account must not leave the organization (it would escape every policy below)
  statement {
    sid       = "DenyLeaveOrganization"
    effect    = "Deny"
    actions   = ["organizations:LeaveOrganization"]
    resources = ["*"]
  }

  # The root user of a member account is denied. Exempt: the short root sessions that the management
  # account opens with sts:AssumeRoot (centralized root access, root_access.tf), which carry the key
  # aws:AssumedRoot and are limited to the AWS task policies (audit, delete root credentials, unlock
  # an S3 bucket policy). Without the exemption the SCP blocks those tasks too.
  statement {
    sid       = "DenyMemberRoot"
    effect    = "Deny"
    actions   = ["*"]
    resources = ["*"]
    condition {
      test     = "StringLike"
      variable = "aws:PrincipalArn"
      values   = ["arn:aws:iam::*:root"]
    }
    condition {
      test     = "Null"
      variable = "aws:AssumedRoot"
      values   = ["true"]
    }
  }

  # Members cannot blind the audit: no stopping, deleting or reconfiguring trails
  statement {
    sid    = "ProtectCloudTrail"
    effect = "Deny"
    actions = [
      "cloudtrail:StopLogging",
      "cloudtrail:DeleteTrail",
      "cloudtrail:UpdateTrail",
      "cloudtrail:PutEventSelectors",
      "cloudtrail:PutInsightSelectors",
    ]
    resources = ["*"]
  }

  # Object Lock GOVERNANCE must hold against an account admin too
  statement {
    sid       = "DenyGovernanceBypass"
    effect    = "Deny"
    actions   = ["s3:BypassGovernanceRetention"]
    resources = ["*"]
  }

  # Tokyo only. Global services are exempt: their API endpoints live in us-east-1.
  statement {
    sid    = "DenyOutsideTokyo"
    effect = "Deny"
    not_actions = [
      "account:*", "aws-portal:*", "billing:*", "budgets:*", "ce:*", "cur:*", "freetier:*",
      "health:*", "iam:*", "organizations:*", "payments:*", "pricing:*", "route53:*",
      "route53domains:*", "sso:*", "sso-directory:*", "identitystore:*", "sts:*", "support:*",
      "tax:*", "trustedadvisor:*", "cloudfront:*", "waf:*", "shield:*", "globalaccelerator:*",
      "s3:GetAccountPublicAccessBlock", "s3:PutAccountPublicAccessBlock", "s3:ListAllMyBuckets",
      "notifications:*", "cost-optimization-hub:*",
      # CloudFront takes its certificate (ACM), its web ACL (WAF) and its flat-rate plan from us-east-1 only (the
      # demo); limited by DenyAcmOutsideTokyoAndVirginia
      "acm:*", "wafv2:*", "pricingplanmanager:*",
    ]
    resources = ["*"]
    condition {
      test     = "StringNotEquals"
      variable = "aws:RequestedRegion"
      values   = ["ap-northeast-1"]
    }
    # Issuing the CloudFront certificate, ACM calls KMS in us-east-1 on the caller's behalf
    # (kms:DescribeKey on aws/acm), and this statement denied it (2026-12-09). Only those calls pass:
    # kms:ViaService is set by ACM and absent from direct calls, which stay denied outside Tokyo.
    condition {
      test     = "StringNotEqualsIfExists"
      variable = "kms:ViaService"
      values   = ["acm.us-east-1.amazonaws.com"]
    }
  }

  # ACM, and since v1.102.0 WAF and the flat-rate plans, are exempt above for one reason: CloudFront takes them
  # from us-east-1 (public demo, ADR 0004). Everywhere else than Tokyo and us-east-1, they stay denied.
  statement {
    sid       = "DenyAcmOutsideTokyoAndVirginia"
    effect    = "Deny"
    actions   = ["acm:*", "wafv2:*", "pricingplanmanager:*"]
    resources = ["*"]
    condition {
      test     = "StringNotEquals"
      variable = "aws:RequestedRegion"
      values   = ["ap-northeast-1", "us-east-1"]
    }
  }
}

resource "aws_organizations_policy" "guardrails" {
  name        = "homepi-guardrails"
  description = "Member accounts: stay in the organization, no root, CloudTrail untouched, no Object Lock bypass, Tokyo only"
  type        = "SERVICE_CONTROL_POLICY"
  # Minified: an SCP holds at most 5,120 characters, and the ACM statement (v1.86.0) adds to it
  content = data.aws_iam_policy_document.guardrails.minified_json
}

resource "aws_organizations_policy_attachment" "guardrails_workloads" {
  policy_id = aws_organizations_policy.guardrails.id
  target_id = local.workloads_ou_id
}

resource "aws_organizations_policy_attachment" "guardrails_security" {
  policy_id = aws_organizations_policy.guardrails.id
  target_id = aws_organizations_organizational_unit.security.id
}
