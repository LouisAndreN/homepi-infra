# GitHub Actions publishes the demo on every release tag (.github/workflows/demo-deploy.yml). No AWS key is
# stored in GitHub: the job exchanges its OIDC token for one hour of homepi-demo-deploy, which can only
# replace the files of the demo bucket and refresh the distribution. It reads nothing else and exists only
# in the demo account, which holds no data.

resource "aws_iam_openid_connect_provider" "github" {
  provider       = aws.demo
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "deploy_trust" {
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
    # Exact match: a branch, a pull request, a fork or a job outside the demo environment is refused
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.deploy_subject]
    }
  }
}

resource "aws_iam_role" "deploy" {
  provider             = aws.demo
  name                 = "homepi-demo-deploy"
  description          = "GitHub Actions: publish the demo build (demo environment, v* tags)"
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "ListTheDemoBucket"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.demo.arn]
  }
  statement {
    sid       = "ReplaceTheBuild"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.demo.arn}/*"]
  }
  statement {
    sid       = "RefreshTheDistribution"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = [aws_cloudfront_distribution.demo.arn]
  }
}

resource "aws_iam_role_policy" "deploy" {
  provider = aws.demo
  name     = "publish-demo"
  role     = aws_iam_role.deploy.id
  policy   = data.aws_iam_policy_document.deploy.json
}

output "demo_url" {
  value = "https://${local.demo_domain}/"
}

output "bucket" {
  value = aws_s3_bucket.demo.id
}

output "distribution_id" {
  value = aws_cloudfront_distribution.demo.id
}

output "deploy_role_arn" {
  value = aws_iam_role.deploy.arn
}
