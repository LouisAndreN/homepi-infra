# terraform test, offline (mocked AWS): what keeps the public demo safe and free of overage
mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
}
mock_provider "aws" {
  alias = "demo"
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::111111111111:function/headers" }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { arn = "arn:aws:cloudfront::111111111111:distribution/E1", domain_name = "d1.cloudfront.net", hosted_zone_id = "Z2FDTNDATAQYW2" }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::homepi-demo-111111111111", bucket_regional_domain_name = "homepi-demo.s3.ap-northeast-1.amazonaws.com" }
  }
}
mock_provider "aws" {
  alias = "demo_us_east_1"
  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:111111111111:global/webacl/homepi-demo/a1" }
  }
  mock_resource "aws_acm_certificate" {
    defaults = { arn = "arn:aws:acm:us-east-1:111111111111:certificate/a1" }
  }
}

override_resource {
  target = aws_route53_record.validation
}

variables {
  management_account_id = "222222222222"
  demo_account_id       = "111111111111"
  parent_zone_name      = "example.com"
}

run "ready_for_the_flat_rate_plan" {
  command = apply

  assert {
    condition     = aws_cloudfront_distribution.demo.web_acl_id == aws_wafv2_web_acl.demo.arn && aws_wafv2_web_acl.demo.scope == "CLOUDFRONT"
    error_message = "The plan needs a web ACL attached to the distribution."
  }
  assert {
    condition     = coalesce(aws_cloudfront_distribution.demo.default_cache_behavior[0].response_headers_policy_id, "none") == "none"
    error_message = "The Free plan refuses a response headers policy of our own."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.demo.default_cache_behavior[0].function_association).event_type == "viewer-response" && one(aws_cloudfront_distribution.demo.default_cache_behavior[0].function_association).function_arn == aws_cloudfront_function.security_headers.arn
    error_message = "Without the function the page has no security header."
  }
  assert {
    condition     = one([for r in aws_wafv2_web_acl.demo.rule : r if r.name == "rate-per-address"]).statement[0].rate_based_statement[0].limit == 2000 && length(one([for r in aws_wafv2_web_acl.demo.rule : r]).action[0].block) == 1
    error_message = "One address must be blocked past its limit."
  }
}
