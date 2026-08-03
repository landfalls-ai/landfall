# Quickstart: Audio Recording Egress + Retention (feature 051)

How to drive capture → playback → expiry locally, and what an operator must decide before enabling this
anywhere real.

---

## 0. Read this before enabling

`VOICE_AUDIO_ENABLED=true` means **Landfall begins storing recordings of human speech.** The routes do not
exist until it is set, and unsetting it is the emergency stop (the controller is not registered, so the
paths 404 and the sweep does not run).

Before enabling in an environment with real users, an operator should have settled:

1. **The retention window.** The platform default is 30 days, the ceiling 90. There is no "keep forever".
2. **Whether the privacy notice covers audio.** Feature 038 recorded the precedent that a legal judgement
   made by an agent is not a substitute for counsel sign-off. Storing voice recordings of identifiable
   people is a materially larger processing activity than anything the platform does today.
3. **Whether the artifacts bucket is acceptable for audio.** Isolation is by key prefix (feature 025's
   design). A separate bucket adds no authorization boundary but reduces the blast radius of a bucket-level
   misconfiguration — see §6.

---

## 1. Bring the stack up

```bash
pnpm install
pnpm dev:up                                  # Postgres, Redis, LocalStack
pnpm nx run persistence:db:generate
pnpm nx run persistence:db:migrate           # applies 0027_voice_recordings
```

Enable the feature for this shell:

```bash
export VOICE_AUDIO_ENABLED=true
export VOICE_RETENTION_DAYS_DEFAULT=30
pnpm nx serve core-api
```

Audio lands in the **existing** artifacts bucket (`ARTIFACTS_BUCKET`, default `landfall-artifacts`) on
LocalStack `s3`, under a `recordings/` key prefix. No new bucket, no new credential.

---

## 2. Start a consented recording

Assumes you already have a session cookie and an open incident (see `specs/020-voice-collaboration/quickstart.md`).

```bash
curl -s -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/recording/start" \
  -H 'content-type: application/json' -b "$COOKIE" \
  -d '{"consent": true}'
```

```jsonc
{ "recording": true, "provenance": {…},
  "recordingId": "0199a1f2-…", "retentionDays": 30, "expiresAt": "2026-09-02T…" }
```

`recordingId`, `retentionDays` and `expiresAt` appear only because the flag is on. With it off the response
is byte-identical to the pre-feature one — which is what lets the existing voice integration specs pass
unmodified.

Without `consent: true` this still returns 400, unchanged from 020b.

---

## 3. Upload audio

Any real audio file of an allow-listed type works. A short one is enough:

```bash
B64=$(base64 -i sample.webm | tr -d '\n')
curl -s -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/recordings/$RECORDING/audio" \
  -H 'content-type: application/json' -b "$COOKIE" \
  -d "{\"contentType\":\"audio/webm\",\"dataBase64\":\"$B64\"}"
```

```jsonc
{ "recordingId": "0199a1f2-…", "seq": 0, "size": 45120, "totalBytes": 45120, "chunkCount": 1 }
```

`seq` is allocated by the server; sending one is ignored. Repeat for further chunks.

**Things worth trying, because they should fail:**

```bash
# after recording/stop, or with a recordingId that isn't the active one
#   -> 409 {"error":"recording_not_active"}   and zero bytes written
# contentType: "audio/aiff"
#   -> 415 {"error":"unsupported_audio_type"}
# a second chunk declaring "audio/ogg" after a first declaring "audio/webm"
#   -> 415 {"error":"unsupported_audio_type"}   (the type is fixed at the first chunk)
# a 20 MiB chunk
#   -> 413 {"error":"chunk_too_large"}         refused, NOT truncated
```

Confirm the key layout in LocalStack:

```bash
aws --endpoint-url http://localhost:4566 s3 ls \
  "s3://landfall-artifacts/tenants/$TENANT/incidents/$INCIDENT/recordings/$RECORDING/"
# 000000.webm
```

The tenant and incident are in the key, and nothing you sent contributed to it.

---

## 4. Stop, list, and play back

```bash
curl -s -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/recording/stop" -b "$COOKIE"
curl -s "$API/o/$SLUG/incidents/$INCIDENT/voice/recordings" -b "$COOKIE"
curl -s "$API/o/$SLUG/incidents/$INCIDENT/voice/recordings/$RECORDING/audio/0" \
  -b "$COOKIE" -o roundtrip.webm
cmp sample.webm roundtrip.webm && echo "byte-identical"
```

The list response contains no storage key, no bucket name and no URL. The fetch returns
`Cache-Control: private, no-store` and the **declared** content type, never one sniffed from the store.

**Cross-tenant check** — sign in as a member of a different organization and request the same
`recordingId`:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  "$API/o/$OTHER_SLUG/incidents/$INCIDENT/voice/recordings/$RECORDING/audio/0" -b "$OTHER_COOKIE"
# 404 — with a body byte-identical to a request for an id that never existed,
#       and no object-store read at all
```

---

## 5. Watch it expire

The sweep runs hourly. To see it now, move the expiry into the past and trigger a pass:

```sql
-- psql against the dev database
UPDATE voice_recordings SET expires_at = now() - interval '1 day' WHERE id = '<recordingId>';
```

```bash
# dev-only manual trigger (mirrors the SLO evaluator's manual hook)
curl -s -X POST "$API/internal/voice-retention/sweep"
```

Then:

```bash
aws --endpoint-url http://localhost:4566 s3 ls \
  "s3://landfall-artifacts/tenants/$TENANT/incidents/$INCIDENT/recordings/$RECORDING/"
# (empty)

curl -s -o /dev/null -w '%{http_code}\n' \
  "$API/o/$SLUG/incidents/$INCIDENT/voice/recordings/$RECORDING/audio/0" -b "$COOKIE"
# 410 — "gone", not "not found"

curl -s "$API/o/$SLUG/incidents/$INCIDENT/timeline" -b "$COOKIE" | jq '.[] | select(.type=="voice.recording_expired")'
```

Run the sweep a second time: the state is identical and there is still exactly **one**
`voice.recording_expired` event.

Note that playback returns 410 as soon as the expiry passes — **before** the sweep runs. The sweep bounds
how long bytes sit on disk; it never bounds access.

---

## 6. Retention administration

```bash
curl -s "$API/o/$SLUG/voice/retention" -b "$ADMIN_COOKIE"
# {"retentionDays":30,"source":"default","limits":{"minDays":1,"maxDays":90,"defaultDays":30}}

curl -s -X PATCH "$API/o/$SLUG/voice/retention" \
  -H 'content-type: application/json' -b "$ADMIN_COOKIE" -d '{"retentionDays": 7}'
# {"retentionDays":7,"source":"organization",…,"recordingsShortened":1}

curl -s -X PATCH "$API/o/$SLUG/voice/retention" \
  -H 'content-type: application/json' -b "$ADMIN_COOKIE" -d '{"retentionDays": 90}'
# {"retentionDays":90,…,"recordingsShortened":0}   <- existing recordings did NOT move later

curl -s -X PATCH "$API/o/$SLUG/voice/retention" \
  -H 'content-type: application/json' -b "$ADMIN_COOKIE" -d '{"retentionDays": 3650}'
# 400 {"error":"invalid_retention"}   <- there is no input meaning "keep forever"
```

A non-admin member gets 403 on all three. Immediate expiry (admin-only) runs the same code path as the
sweep, so the bytes are gone when it returns:

```bash
curl -s -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/recordings/$RECORDING/expire" -b "$ADMIN_COOKIE"
```

---

## 7. Recommended deployment backstop (not the mechanism)

Add a bucket lifecycle rule at the **platform ceiling**, under the recordings prefix:

```hcl
rule {
  id     = "voice-recordings-backstop"
  status = "Enabled"
  filter { prefix = "tenants/" }
  expiration { days = 90 }   # == VOICE_RETENTION_DAYS_MAX
}
```

This is defence in depth against the application ever failing to delete. It is safe **only** because it is
set at the ceiling — a rule shorter than the ceiling would delete audio earlier than the window a
participant consented to, which is worse than the problem it solves. It is not the enforcement mechanism
(research §3): it cannot express per-organization windows and cannot tell the API that audio expired.

If you choose a **separate bucket** for audio instead of sharing `ARTIFACTS_BUCKET`, note that it changes
no authorization boundary — the same IAM principal reads both — and requires its own Terraform, IAM policy
and lifecycle rule. It is worth doing for blast-radius reasons, and it is a deployment change, not a code
one.

---

## 8. Running the tests

```bash
pnpm nx test voice                                   # pure model + guardrails
pnpm nx run core-api:test:integration                # includes voice-recording.integration-spec.ts
```

`voice.integration-spec.ts` and `voice-streaming.integration-spec.ts` must pass **unmodified** (SC-010) —
if either needed editing, the transcript paths were touched and something is wrong.

The isolation and "bytes are actually gone" guarantees are asserted in the Testcontainers suite and **not**
against the dev database: dev's `DATABASE_URL` is a superuser, so RLS is inert there and a tenant-isolation
test would pass whether or not the policy exists.
