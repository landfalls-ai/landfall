# Data Model: Artifacts Considered in the Postmortem Summary

No new entity, no new table, no new event type. This feature adds exactly one
field to one existing type.

## Modified: `PostmortemDraft` (`libs/scribe/src/types.ts`)

| Field | Type | Presence | Source |
|---|---|---|---|
| `artifacts` | `ArtifactView[]` | Always present (empty array when nothing was shared) | `projectArtifacts(events)` from `@landfall/artifacts`, called once after the main fold loop |

**Why always-present, not optional-when-empty** (contrast with `voice?`,
`onCall?`, `wrongContext?`, `consideredNotAdmitted?`, which are all `field?:`
and omitted entirely when their triggering event family never occurred):
those four optional fields each represent a distinct *kind* of incident whose
ABSENCE is itself informative — "this incident had no voice collaboration,"
"no on-call was paged," "nothing was contested," "nothing was staged-but-
unadmitted." Zero shared artifacts is not a distinct kind of incident in that
sense; it is the ordinary case, exactly like zero remediations
(`remediations: RemediationLedgerEntry[]`) or zero widgets
(`widgets: WidgetEntry[]`) already render as empty arrays rather than an
absent field. `artifacts` follows those, not the optional-section group.

## Reused, unmodified: `ArtifactView` (`libs/artifacts/src/types.ts`)

```ts
export interface ArtifactView {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: SafeRenderMode;
  sharer: Pick<SharerIdentity, 'displayName' | 'initials' | 'kind'>;
  sharedAt: string;
  openUrl: string;
}
```

Already covers every field the spec's acceptance scenarios need (filename, who
shared it, when). No change.

## Modified: `ParticipantSection` accounting (`libs/scribe/src/postmortem.ts`)

No type change — `ParticipantSection` (`libs/scribe/src/types.ts:51-60`) already
has `contributions: number` and `items: string[]`; this feature only adds a new
source of increments/pushes to those same existing fields, via the new
`case 'artifact.shared':` in the fold. The participant KEY used
(`` `${humanActorId}::${agentInstanceId ?? ''}` ``) is the exact same key the
`edge.*` case already uses, so a contributor who both queried logs AND shared an
artifact accumulates under one `ParticipantSection`, never two (FR-002's "never
split into two different-looking entries").

## Event shape read (unmodified, pre-existing): `artifact.shared`

Payload fields consumed by the new switch case (all already present on the
existing event, `libs/artifacts/src/events.ts:33-51`):

| Field | Used for |
|---|---|
| `humanActorId` | Participant key, timeline `actor` |
| `agentInstanceId` | Participant key (edge-agent disambiguation) |
| `edgeAgentLabel` | `ParticipantSection.edgeAgentLabel` |
| `displayName` | `ParticipantSection.displayName` |
| `kind` | `ParticipantSection.kind` (`'member' \| 'guest' \| 'agent'`) |
| `filename` | Timeline/contribution item label |

No new field is read from the event that isn't already written today — this
feature teaches the reader, not the writer.
