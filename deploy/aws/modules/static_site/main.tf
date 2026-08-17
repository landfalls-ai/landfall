# Static site module — research.md Decision 4 (S3 + CloudFront, not proxied through the app
# instance) — reused for both `web` and `marketing`.
#
# NOTE: ACM certificates used by CloudFront must be requested in us-east-1, regardless of which
# region the rest of the infrastructure lives in. This whole plan already fixes us-east-1 as the
# single region (research.md/plan.md Technical Context), so the module's default provider is
# correct as-is; if that ever changes, this module needs a `providers = { aws = aws.us_east_1 }`
# alias passed in from the root.

locals {
  bucket_name = "landfall-${var.environment}-${var.site_name}"
  all_aliases = concat([var.domain_name], var.additional_aliases)
}

resource "aws_s3_bucket" "site" {
  bucket = local.bucket_name

  tags = {
    environment = var.environment
    project     = "landfall"
    site        = var.site_name
  }
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "site" {
  bucket = aws_s3_bucket.site.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# ---- CloudFront: Origin Access Control (no public S3 access — only CloudFront can read) ----

resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "landfall-${var.environment}-${var.site_name}-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# ---- ACM certificate (DNS-validated against the shared zone) ----

resource "aws_acm_certificate" "site" {
  domain_name               = var.domain_name
  subject_alternative_names = var.additional_aliases
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.site.domain_validation_options : dvo.domain_name => {
      name  = dvo.resource_record_name
      type  = dvo.resource_record_type
      value = dvo.resource_record_value
    }
  }

  zone_id         = var.route53_zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.value]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "site" {
  certificate_arn         = aws_acm_certificate.site.arn
  validation_record_fqdns = [for r in aws_route53_record.cert_validation : r.fqdn]
}

# ---- CloudFront distribution ----

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  default_root_object = "index.html"
  aliases             = local.all_aliases
  price_class         = "PriceClass_100" # US/Canada/Europe edge locations only — cheapest tier

  origin {
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_id                = "s3-${local.bucket_name}"
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-${local.bucket_name}"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true

    # AWS managed "CachingOptimized" policy — sensible TTLs (min 1s, default 1 day, max 1 year),
    # no extra cost, no need to hand-roll a custom cache policy (research.md Decision 12: this is
    # part of the baseline bot/traffic-abuse mitigation — repeat/bot crawling serves from edge
    # cache instead of hitting S3 on every request).
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"

    # AWS managed "SecurityHeadersPolicy": adds HSTS, X-Content-Type-Options: nosniff,
    # X-Frame-Options: SAMEORIGIN, Referrer-Policy, and X-XSS-Protection at zero cost, the same
    # managed-policy-over-hand-rolled choice as the cache policy above. This module fronts every
    # static site (dev web+docs, prod web+marketing), all HTTPS-only SPAs already behind
    # redirect-to-https, and none is ever framed cross-origin, so one shared policy is correct
    # for all of them; if a future site needs to be embeddable, that is the moment this becomes
    # a per-site variable rather than a constant.
    response_headers_policy_id = "67f7725c-6f97-4210-82d7-5512b31e9d03"
  }

  # SPA fallback: any 404 from S3 (client-side route) serves index.html instead.
  #
  # `error_caching_min_ttl` is pinned explicitly (300s, the provider's own default
  # when the attribute is omitted) rather than left implicit. `custom_error_response`
  # is a TypeSet block, and an Optional+Computed attribute left unset makes every
  # `terraform plan` show a perpetual remove+recreate of both blocks — AWS always
  # returns a concrete TTL, so the state-side hash never matches a config-side hash
  # computed without one. Pinning the value AWS already defaults to is a no-op
  # functionally and eliminates the non-actionable diff for good.
  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 300
  }

  # A private S3 bucket without s3:ListBucket returns 403 (not 404) for a path that
  # doesn't exist as a real object — it can't distinguish "missing" from "exists but
  # you can't see it" without list access, so it defaults to 403 for security. Every
  # client-side SPA route (e.g. /onboarding/verify?token=...) hits exactly this case,
  # so the 404-only fallback above silently misses it, surfacing S3's raw "Access
  # Denied" XML to real users instead of the app.
  #
  # 2026-08-10 operator note: this block was declared here but never applied to the
  # `prod`/marketing distribution (E2LSI569YJTAJO) — confirmed live via
  # `aws cloudfront get-distribution-config`, which showed only the 404 entry.
  # Every non-file path (including the `/favicon.ico` convention Google's crawler
  # checks) was hitting S3's raw, unbranded "Access Denied" XML instead of the SPA,
  # which is the most likely reason Google Search shows a generic fallback icon for
  # landfalls.ai instead of the real Beacon favicon. Reconciled directly via
  # `aws cloudfront update-distribution` (operator had no way to run `terraform
  # apply` against prod at the time); this code change brings the checked-in config
  # back to describing exactly what is now live, so the next real `terraform apply`
  # is a genuine no-op here rather than a surprise.
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 300
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.site.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = {
    environment = var.environment
    project     = "landfall"
    site        = var.site_name
  }
}

# ---- S3 bucket policy: only this CloudFront distribution may read ----

data "aws_iam_policy_document" "site_bucket_policy" {
  statement {
    sid    = "AllowCloudFrontServicePrincipalReadOnly"
    effect = "Allow"
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = data.aws_iam_policy_document.site_bucket_policy.json
}

# ---- Route 53 alias records -> this CloudFront distribution ----
#
# One record per alias the cert/distribution actually serves (var.domain_name PLUS every
# additional_aliases entry, e.g. "www"), not just the primary domain_name — the CloudFront
# distribution and ACM cert both already cover every alias in local.all_aliases, so a site with
# additional_aliases would otherwise validate/serve correctly but silently fail to resolve on
# its secondary names (nothing pointed them at CloudFront).
resource "aws_route53_record" "site" {
  for_each = toset(local.all_aliases)

  zone_id = var.route53_zone_id
  name    = each.value
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.site.domain_name
    zone_id                = aws_cloudfront_distribution.site.hosted_zone_id
    evaluate_target_health = false
  }
}
