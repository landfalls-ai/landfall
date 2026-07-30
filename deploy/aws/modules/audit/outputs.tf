output "trail_arn" {
  value = aws_cloudtrail.this.arn
}

output "log_bucket" {
  value = aws_s3_bucket.trail.bucket
}
