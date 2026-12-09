# homepi.<domain>: records in the parent zone of the management account, no zone of its own (ADR 0004,
# revised 2026-12-09). The deploy role has no Route 53 right either way; a delegated zone would only make
# the demo account manage its own DNS, for 6 $ a year. Moving to one later is a cut-over of a few minutes:
# create the zone in the demo account, copy these records, add the NS delegation, remove them here.

data "aws_route53_zone" "parent" {
  name         = var.parent_zone_name
  private_zone = false
}

# Only Amazon may issue certificates for the demo name
resource "aws_route53_record" "caa" {
  zone_id = data.aws_route53_zone.parent.zone_id
  name    = local.demo_domain
  type    = "CAA"
  ttl     = 3600
  records = ["0 issue \"amazon.com\"", "0 issuewild \";\""]
}

# The certificate belongs to the demo account (CloudFront there uses it); its validation record goes in
# the parent zone
resource "aws_acm_certificate" "demo" {
  provider          = aws.demo_us_east_1
  domain_name       = local.demo_domain
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "validation" {
  for_each = {
    for o in aws_acm_certificate.demo.domain_validation_options : o.domain_name => {
      name   = o.resource_record_name
      type   = o.resource_record_type
      record = o.resource_record_value
    }
  }
  zone_id         = data.aws_route53_zone.parent.zone_id
  name            = each.value.name
  type            = each.value.type
  ttl             = 300
  records         = [each.value.record]
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "demo" {
  provider                = aws.demo_us_east_1
  certificate_arn         = aws_acm_certificate.demo.arn
  validation_record_fqdns = [for r in aws_route53_record.validation : r.fqdn]
}

resource "aws_route53_record" "site" {
  for_each = toset(["A", "AAAA"])
  zone_id  = data.aws_route53_zone.parent.zone_id
  name     = local.demo_domain
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.demo.domain_name
    zone_id                = aws_cloudfront_distribution.demo.hosted_zone_id
    evaluate_target_health = false
  }
}
