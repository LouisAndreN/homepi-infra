# The site: a private bucket read only by one CloudFront distribution (Origin Access Control). No API, no
# Lambda, no logs of visitors: the build answers every data request from fictional data in the browser.

resource "aws_s3_bucket" "demo" {
  provider = aws.demo
  bucket   = local.bucket
  # The content is a build: redeploying a tag recreates it, nothing here needs a backup
  force_destroy = true
}

resource "aws_s3_bucket_ownership_controls" "demo" {
  provider = aws.demo
  bucket   = aws_s3_bucket.demo.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "demo" {
  provider                = aws.demo
  bucket                  = aws_s3_bucket.demo.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "demo" {
  provider = aws.demo
  bucket   = aws_s3_bucket.demo.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "demo" {
  provider                          = aws.demo
  name                              = "homepi-demo"
  description                       = "CloudFront reads the demo bucket; nobody else"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_iam_policy_document" "demo_bucket" {
  statement {
    sid       = "CloudFrontDistributionOnly"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.demo.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.demo.arn]
    }
  }
  statement {
    sid       = "TLSOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.demo.arn, "${aws_s3_bucket.demo.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "demo" {
  provider   = aws.demo
  bucket     = aws_s3_bucket.demo.id
  policy     = data.aws_iam_policy_document.demo_bucket.json
  depends_on = [aws_s3_bucket_public_access_block.demo]
}

# Security headers. The build has no inline script (register-sw.js, v1.86.0) and fetches nothing outside
# its origin; React sets styles through the DOM, and index.html keeps one small inline <style>.
# Written by a function at the edge (v1.102.0): the flat-rate Free plan (flat_rate.tf) refuses a response headers
# policy of our own. It does not run on an error answer (403 of a missing file): that one carries no page.
locals {
  security_headers = {
    "content-security-policy" = join("; ", [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'",
      "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'self'",
      "form-action 'none'", "frame-ancestors 'none'",
    ])
    "strict-transport-security" = "max-age=31536000; includeSubDomains"
    "x-content-type-options"    = "nosniff"
    "x-frame-options"           = "DENY"
    "referrer-policy"           = "no-referrer"
    "permissions-policy"        = "camera=(), microphone=(), geolocation=(), payment=()"
  }
}

resource "aws_cloudfront_function" "security_headers" {
  provider = aws.demo
  name     = "homepi-demo-security-headers"
  runtime  = "cloudfront-js-2.0"
  comment  = "Security headers of the demo"
  publish  = true
  code     = templatefile("${path.module}/security_headers.js.tftpl", { headers = jsonencode(local.security_headers) })
}

# The policy that carried them until v1.102.0, attached to nothing: CloudFront refuses to delete it in the apply that
# detaches it. Free. Remove this block in a later release.
resource "aws_cloudfront_response_headers_policy" "demo" {
  provider = aws.demo
  name     = "homepi-demo-security"
  security_headers_config {
    content_security_policy {
      content_security_policy = join("; ", [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'",
        "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'self'",
        "form-action 'none'", "frame-ancestors 'none'",
      ])
      override = true
    }
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      override                   = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }
  }
  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(), microphone=(), geolocation=(), payment=()"
      override = true
    }
  }
}

resource "aws_cloudfront_distribution" "demo" {
  provider            = aws.demo
  enabled             = true
  comment             = "HomePi public demo (fictional data)"
  aliases             = [local.demo_domain]
  default_root_object = "index.html"
  http_version        = "http2and3"
  is_ipv6_enabled     = true
  web_acl_id          = aws_wafv2_web_acl.demo.arn # required by the flat-rate plan (flat_rate.tf)
  # Edge locations in Asia (Japan included), North America and Europe
  price_class = "PriceClass_200"

  origin {
    origin_id                = "demo-bucket"
    domain_name              = aws_s3_bucket.demo.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.demo.id
  }

  default_cache_behavior {
    target_origin_id       = "demo-bucket"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.security_headers.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.demo.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}
