# demo.<domain>: a zone of its own in the demo account, delegated from the parent zone in the management
# account. The demo account can change its own records only; the parent zone (and the mail subdomain
# later, in the homepi account) stay out of its reach (interview sheet Q11.2).

resource "aws_route53_zone" "demo" {
  provider = aws.demo
  name     = local.demo_domain
  comment  = "HomePi public demo (fictional data)"
}

data "aws_route53_zone" "parent" {
  name         = var.parent_zone_name
  private_zone = false
}

resource "aws_route53_record" "delegation" {
  zone_id = data.aws_route53_zone.parent.zone_id
  name    = local.demo_domain
  type    = "NS"
  ttl     = 172800
  records = aws_route53_zone.demo.name_servers
}

# Only Amazon may issue certificates for the demo name
resource "aws_route53_record" "caa" {
  provider = aws.demo
  zone_id  = aws_route53_zone.demo.zone_id
  name     = local.demo_domain
  type     = "CAA"
  ttl      = 3600
  records  = ["0 issue \"amazon.com\"", "0 issuewild \";\""]
}

resource "aws_acm_certificate" "demo" {
  provider          = aws.demo_us_east_1
  domain_name       = local.demo_domain
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "validation" {
  provider = aws.demo
  for_each = {
    for o in aws_acm_certificate.demo.domain_validation_options : o.domain_name => {
      name   = o.resource_record_name
      type   = o.resource_record_type
      record = o.resource_record_value
    }
  }
  zone_id         = aws_route53_zone.demo.zone_id
  name            = each.value.name
  type            = each.value.type
  ttl             = 300
  records         = [each.value.record]
  allow_overwrite = true
}

# Waits until ACM sees the record, which needs the delegation from the parent zone first
resource "aws_acm_certificate_validation" "demo" {
  provider                = aws.demo_us_east_1
  certificate_arn         = aws_acm_certificate.demo.arn
  validation_record_fqdns = [for r in aws_route53_record.validation : r.fqdn]
  depends_on              = [aws_route53_record.delegation]
}

resource "aws_route53_record" "site" {
  provider = aws.demo
  for_each = toset(["A", "AAAA"])
  zone_id  = aws_route53_zone.demo.zone_id
  name     = local.demo_domain
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.demo.domain_name
    zone_id                = aws_cloudfront_distribution.demo.hosted_zone_id
    evaluate_target_health = false
  }
}
