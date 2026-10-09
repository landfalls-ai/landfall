# Contract: AWS trust-policy generation (Story 2 / issue #606)

## `GET /o/:slug/integrations/aws/role-setup/trust-policy`

**Response 200** (a cloud identity is available — the common case on every real deployment):

```jsonc
{
  "available": true,
  "principalArn": "arn:aws:iam::692539599137:role/landfall-dev-app-instance",
  "document": {
    "Version": "2012-10-17",
    "Statement": [{
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::692539599137:role/landfall-dev-app-instance" },
      "Action": "sts:AssumeRole",
      "Condition": { "StringEquals": { "sts:ExternalId": "<the org's current draft externalId>" } }
    }]
  }
}
```

**Response 200** (no cloud identity — local dev, CI; matches `AwsOnboardingInfoService`'s own
honesty contract, feature 081, unchanged):

```jsonc
{ "available": false, "reason": "this deployment runs with no AWS identity; automated role onboarding is unavailable — use keys-mode setup instead" }
```

**Response 404**: no draft exists yet for this organization — the wizard's client calls
`POST /o/:slug/integrations/aws/role-setup` (see `aws-role-draft.md`) first.

**Behavior**:
- `principalArn` comes from `AwsOnboardingInfoService.info()` — completely unchanged, called as-is,
  never re-derived (research.md R4).
- `document` is `buildTrustPolicy(principalArn, draft.externalId)` — a pure function, no I/O beyond
  the two reads above.
- Cached exactly as much as `AwsOnboardingInfoService.info()` already is (per-process, success-only
  — FR-008) and no more; this route adds no cache of its own since assembling the document from two
  already-resolved values costs nothing worth caching.
