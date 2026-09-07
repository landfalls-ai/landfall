// bedrock-env-scrub.mjs — the ONE deliberate process-level side effect in the
// model layer, kept out of model.mjs so that file stays a pure function of its
// config argument (pluggable-core R5; agent-model-label.spec.ts asserts model.mjs
// never mentions process.env). The behaviour is byte-for-byte what model.mjs's
// bedrock branch did before pluggable-core.
//
// Root-caused ECONNREFUSED 127.0.0.1:4566 bug: feature 002's LocalStack-targeting
// config (AWS_ENDPOINT_URL/AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY — read explicitly
// by CloudWatchPlugin (and, until suggest-only remediation, the AWS write adapter) via config.aws, and populated in THIS
// container's real env by feature 002's own SSM secrets) shares its names with the
// GENERIC environment variables the AWS SDK v3 default credential/endpoint chain
// recognizes for EVERY client. BedrockModel takes no explicit endpoint/credentials
// override, so it silently inherited these — landing on LocalStack's port with
// LocalStack's dummy creds instead of real Bedrock + the EC2 instance's IAM role.
// Clearing them here is safe: CloudWatchPlugin (and, until suggest-only remediation, the AWS write adapter) already
// captured config.aws's values in their own closures at NestJS bootstrap (long
// before any diagnosis run), so they never re-read process.env afterward.
export function scrubLocalStackAwsEnv() {
  delete process.env.AWS_ENDPOINT_URL;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
}
