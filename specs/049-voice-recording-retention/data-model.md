# Data Model: Audio Recording Egress + Retention for Voice (feature 049)

Everything this feature adds. One new table, one additive column on `organizations`, one new
`SECURITY DEFINER` routine, additive fields on two existing timeline payloads, one new timeline event type,
and a deterministic object-key layout. No existing column, payload field, or event type changes meaning.

---

## 1. `voice_recordings` — the recording ledger (migration `0027_voice_recordings`)

Tenant-scoped, `FORCE ROW LEVEL SECURITY`, identical in shape to `integration_configs` (0017) and
`slo_definitions` (0011).

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` PK | **is** the `recordingId`; server-minted at `recording/start`. |
| `tenant_id` | `UUID NOT NULL` | FK → `organizations(id)`, `ON DELETE RESTRICT` (matching 0017). RLS key. |
| `incident_id` | `UUID NOT NULL` | FK → `incidents(id)`, `ON DELETE CASCADE`. |
| `started_at` | `TIMESTAMPTZ NOT NULL` | Consent time. The expiry anchor (research §7). |
| `stopped_at` | `TIMESTAMPTZ` | NULL until `recording/stop`; stays NULL for an abandoned recording. |
| `retention_days` | `INT NOT NULL` | The window consented to. `CHECK (retention_days BETWEEN 1 AND 3650)` — an absolute sanity bound; the *effective* ceiling is the platform maximum, applied in code (FR-022). |
| `expires_at` | `TIMESTAMPTZ NOT NULL` | **Effective** expiry. `NOT NULL` is the storage-layer half of SC-004/SC-008: no row can exist without one. Only ever moved earlier (FR-024). |
| `content_type` | `TEXT` | NULL until the first chunk; fixed thereafter (FR-007). `CHECK` against the audio allow-list. |
| `chunk_count` | `INT NOT NULL DEFAULT 0` | Doubles as the **atomic sequence allocator** (research §6). Next `seq` = the value returned by the incrementing `UPDATE`, minus one. |
| `total_bytes` | `BIGINT NOT NULL DEFAULT 0` | Advisory (spec §Accepted limitations 3): over-counts if an object write fails. |
| `state` | `TEXT NOT NULL DEFAULT 'active'` | `CHECK (state IN ('active','stopped','deleted'))`. |
| `deleted_at` | `TIMESTAMPTZ` | Set by the sweep **after** the bytes are gone. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Repo convention. |

**Indexes**

- `UNIQUE (id)` (PK).
- `(tenant_id)` — RLS-friendly, matches every other tenant table.
- `(tenant_id, incident_id)` — the playback list query.
- `(expires_at) WHERE deleted_at IS NULL` — the sweep's only scan; partial so already-collected rows fall
  out of the index entirely.

**RLS**

```sql
ALTER TABLE "voice_recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voice_recordings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "voice_recordings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
```

**State transitions** — the only legal ones:

```
(none) --start--> active --stop--> stopped --sweep--> deleted
                    |                                    ^
                    +--------------- sweep --------------+   (abandoned: never stopped, FR-021)
```

`deleted` is terminal. No transition ever moves `expires_at` later.

---

## 2. `organizations.voice_retention_days` (same migration)

`INT NULL`. NULL ⇒ use the platform default. Administrator-settable within `[1, VOICE_RETENTION_DAYS_MAX]`
(FR-023); clearing it restores the default. One additive nullable column, in the same style as feature
034's `admission_policy` and 043's `sso_required`.

There is deliberately **no** "unlimited" sentinel. The absence of a representable value for "keep forever"
is what makes SC-008 a structural property rather than a validation rule someone can later relax.

---

## 3. `landfall_list_expiring_voice_recording_tenant_ids(cutoff)` (same migration)

```sql
CREATE OR REPLACE FUNCTION "landfall_list_expiring_voice_recording_tenant_ids"(cutoff timestamptz)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM voice_recordings
   WHERE deleted_at IS NULL AND expires_at <= cutoff;
$$;
GRANT EXECUTE ON FUNCTION "landfall_list_expiring_voice_recording_tenant_ids"(timestamptz) TO "landfall_app";
```

Copies `landfall_list_slo_tenant_ids` (0012) exactly, including the pinned `search_path`. Exposes **only**
tenant ids, never row data. The sweep calls it, then re-enters RLS via `withTenant` per tenant for the
actual rows (FR-020, research §5).

---

## 4. Object-key layout

```
tenants/{tenantId}/incidents/{incidentId}/recordings/{recordingId}/{seq}{ext}
```

Derived **entirely** from server-side values (FR-009): tenant and incident from the route + session,
`recordingId` from the ledger, `seq` from the atomic allocation, `ext` from the validated content type. No
client string contributes. Every path component is passed through the same `[^A-Za-z0-9_-] → _` sanitizer
`libs/artifacts/src/storage-key.ts` already applies, so a crafted value cannot smuggle `..`.

`seq` is zero-padded to 6 digits (`000000.webm`) so lexicographic order equals numeric order — which makes
a manual bucket inspection during an incident readable, and costs nothing.

| Content type | ext |
|---|---|
| `audio/webm` | `.webm` |
| `audio/ogg` | `.ogg` |
| `audio/mpeg` | `.mp3` |
| `audio/mp4` | `.m4a` |
| `audio/wav` | `.wav` |

The allow-list is deny-by-default: anything else is refused (415), never stored with a `.bin` fallback.
This differs from `extForContentType` in `libs/artifacts`, which falls back — appropriate there, wrong here.

---

## 5. Timeline payload changes

### `voice.recording_started` — additive fields only

```jsonc
{
  "consent": true,               // unchanged
  "startedBy": "<userId>",       // unchanged
  "provenance": { … },           // unchanged
  // added ONLY when VOICE_AUDIO_ENABLED (FR-001/SC-013):
  "recordingId": "<uuid>",
  "retentionDays": 30,
  "expiresAt": "2026-09-02T10:14:03.000Z"
}
```

With the flag off the payload is byte-identical to today's — which is what lets the existing voice
integration specs pass unmodified (SC-010/SC-013).

`expiresAt` here is the **consented** expiry and is immutable. The ledger's `expires_at` is the **effective**
one and may be earlier (FR-024). The two are allowed to differ; the difference is the record of a policy
that was tightened.

### `voice.recording_stopped` — additive fields only

```jsonc
{
  "stoppedBy": "<userId>",       // unchanged
  // added ONLY when enabled AND a recordingId was minted:
  "recordingId": "<uuid>",
  "chunkCount": 42,
  "totalBytes": 1893271,
  "contentType": "audio/webm"
}
```

### `voice.recording_expired` — NEW event type

```jsonc
{
  "recordingId": "<uuid>",
  "chunkCount": 42,
  "totalBytes": 1893271,
  "expiresAt": "2026-09-02T10:14:03.000Z",
  "deletedAt": "2026-09-02T11:00:07.000Z",
  "reason": "retention" | "admin-expire"
}
```

Appended by a **system actor** (`system:voice-retention`) through `IncidentsService.appendSystemEvent` — the
same audited, optimistic-concurrency append path every other machine-originated event uses.

Feature 048 deliberately added zero new event types; this one is warranted because "the audio for this
incident no longer exists" is a fact about the incident that has no other home, and a postmortem reader
deserves to see that audio existed and is gone rather than infer it from silence. It carries **no bytes and
no key** (GR-004).

**Inertness requirement**: no existing projection may change behaviour because of it. `voice.*` folds filter
on `VOICE_EVENT_TYPES.SEGMENT`; the incident read-model and metrics projections switch on `incident.opened`
/ `status.changed` / `severity.changed`. A task asserts an incident carrying this event projects
identically to one without it.

---

## 6. Pure model additions — `libs/voice/src/recording.ts` (new)

All total, I/O-free, clock-injected, exhaustively unit-testable with no infrastructure — the same shape as
`stream.ts` (048) and `media.ts` (020b).

| Export | Purpose |
|---|---|
| `AUDIO_CONTENT_TYPES` | The deny-by-default allow-list (§4). |
| `extForAudioType(ct)` | Validated type → extension. Returns `null` for anything off the list — no `.bin` fallback. |
| `checkAudioChunkPolicy({ contentType, size, existingContentType }, caps)` | The single pure gate: empty / too-large / unsupported-type / type-mismatch, mirroring `checkUploadPolicy`'s result shape so the controller's status mapping is familiar. |
| `recordingObjectKey(tenantId, incidentId, recordingId, seq, ext)` | The §4 layout, with the same sanitizer and the 6-digit pad. |
| `RETENTION_DEFAULTS` | `{ defaultDays: 30, maxDays: 90, minDays: 1 }`. |
| `effectiveRetentionDays(orgSetting, limits)` | NULL ⇒ default; always clamped to `[min, max]`. Total — cannot return an out-of-range or absent value (SC-008). |
| `computeExpiresAt(startedAtIso, days)` | Start-anchored expiry (research §7). |
| `descendOnly(currentIso, candidateIso)` | The monotone rule for FR-024, as a pure function so it is unit-tested rather than asserted only through SQL. |
| `isExpired(expiresAtIso, nowIso)` | Used by the read path to refuse playback independently of the sweep (spec §Accepted limitations 2). |

Nothing here touches the object store, Prisma, a clock, or `process.env`.

---

## 7. `ObjectStore` port change

```ts
abstract class ObjectStore {
  abstract put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  abstract get(key: string): Promise<StoredObject | null>;
  abstract exists(key: string): Promise<boolean>;
  abstract delete(key: string): Promise<void>;   // NEW — idempotent: a missing key is success
}
```

Moves to `apps/core-api/src/object-store/`, exported by a new `ObjectStoreModule` that both
`ArtifactsModule` and `VoiceModule` import (research §2). No listing method is added, deliberately.

---

## 8. Configuration additions (`libs/config`)

| Env var | Default | Purpose |
|---|---|---|
| `VOICE_AUDIO_ENABLED` | `false` | Master switch; when false the routes are not registered and the sweep does not run (FR-001/FR-002). |
| `VOICE_RETENTION_DAYS_DEFAULT` | `30` | Platform default window. |
| `VOICE_RETENTION_DAYS_MAX` | `90` | Platform ceiling; no tenant setting may exceed it. |
| `VOICE_MAX_AUDIO_CHUNK_BYTES` | `8388608` (8 MiB) | Per-chunk cap. |
| `VOICE_MAX_RECORDING_BYTES` | `536870912` (512 MiB) | Per-recording total cap. |

The bucket is **not** a new setting: audio uses `ARTIFACTS_BUCKET` under a distinct key prefix (research
§2). Exposed as one `AppConfigService.voiceAudio` getter, matching the `artifacts` getter's shape.
