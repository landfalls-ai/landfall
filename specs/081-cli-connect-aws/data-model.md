# Data Model: 081-cli-connect-aws

**Zero migrations, zero new stored entities.** Everything durable already exists (079's
connection shape). New in-memory/wire shapes only:

- **OnboardingInfo** (wire): `{available: true, principalArn, accountId, suggestedRegion} |
  {available: false, reason}` — derived from STS GetCallerIdentity on the platform's own chain,
  cached in-process after first success. Assumed-role ARN → role principal:
  `arn:aws:sts::A:assumed-role/N/S` ⇒ `arn:aws:iam::A:role/N`; any other identity ARN passes
  through unchanged.
- **Template pin** (CLI constant): `{repo, tag: 'v0.1.0', path, sha256}` — changed only by a
  reviewed CLI release.
- **External id** (CLI, transient): 24 random bytes, base64url (≥16-byte entropy per FR-007);
  exists in memory, the CloudFormation parameter, and the registration body — nowhere else, and
  in no log line.
- **Connection** (existing, 079): default `connectionId` = `aws-<accountId>`; label defaults to
  `AWS <accountId>`; member fields exactly as 079 defined them.
