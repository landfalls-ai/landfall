output "repository_uris" {
  value = { for k, r in aws_ecrpublic_repository.this : k => r.repository_uri }
}
