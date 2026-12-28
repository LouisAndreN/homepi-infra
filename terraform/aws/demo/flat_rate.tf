# No bill can follow traffic (v1.102.0, ADR 0004 revision): the distribution goes on CloudFront's flat-rate Free plan,
# 0 $ a month without overage charges, attacks included. Beyond 1 million requests or 100 GB a month AWS may serve
# the site from fewer or more distant places; it does not charge.
#
# The plan needs this web ACL, attached to the distribution. The subscription itself is made by
# scripts/demo/flat-rate-plan: the AWS provider 6.71.0 has no resource for it that we have verified. Until then the web
# ACL is charged at the usual WAF price: subscribe right after the apply.
resource "aws_wafv2_web_acl" "demo" {
  provider    = aws.demo_us_east_1 # scope CLOUDFRONT exists there only; the SCP allows WAF in Tokyo and us-east-1
  name        = "homepi-demo"
  description = "Public demo: one address cannot flood it"
  scope       = "CLOUDFRONT"

  default_action {
    allow {}
  }

  # A visit is a few dozen requests: 2,000 in five minutes from one address is not a reader, and leaves room for an
  # office behind one address. A blocked request does not count against the plan's allowance.
  rule {
    name     = "rate-per-address"
    priority = 1

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit                 = 2000
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "homepi-demo-rate"
      sampled_requests_enabled   = false # no visitor data kept
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "homepi-demo"
    sampled_requests_enabled   = false
  }
}

output "web_acl_arn" {
  value = aws_wafv2_web_acl.demo.arn
}

output "distribution_arn" {
  value = aws_cloudfront_distribution.demo.arn
}
