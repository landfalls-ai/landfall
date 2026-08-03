output "bucket_name" {
  value = aws_s3_bucket.site.bucket
}

output "bucket_arn" {
  description = "For the deploy_role module's S3 sync permissions."
  value       = aws_s3_bucket.site.arn
}

output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}

output "distribution_domain_name" {
  value = aws_cloudfront_distribution.site.domain_name
}

output "url" {
  value = "https://${var.domain_name}"
}
